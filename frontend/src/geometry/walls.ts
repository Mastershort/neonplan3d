// Wall generation from room polygons.
//
// Rooms are drawn at the centre line of interior walls. Edges shared by two rooms become one
// interior wall centred on the edge; edges with a room on one side only become exterior walls that
// grow outwards. Edges are split wherever a vertex of another room lies on them, so partially shared
// edges and T-junctions work. Wall ends are mitred at every node by intersecting the face lines of
// neighbouring walls.

import type { FreeWall, Opening, Room, Vec2 } from "../model.ts";
import { pointInPolygon, signedArea } from "../model.ts";

export interface WallSource {
  room_id: string;
  /** Index of the edge in the room's stored point order (points[edge] -> points[edge + 1]). */
  edge: number;
  /** Covered range along that edge, in metres from points[edge]. */
  t0: number;
  t1: number;
}

export interface Wall {
  id: string;
  a: Vec2;
  b: Vec2;
  /** Distance of the left face (normal (-dz, dx)) from the line a-b. */
  left: number;
  /** Distance of the right face (normal (dz, -dx)) from the line a-b. */
  right: number;
  exterior: boolean;
  /** Room on the left / right side of a -> b. Exterior walls have their room on the left. */
  roomLeft: string | null;
  roomRight: string | null;
  sources: WallSource[];
  /** Footprint polygon, counter-clockwise, mitred at both ends. */
  footprint: Vec2[];
  /** A free-standing wall drawn on its own (its id). */
  free?: string;
  /** Own height in metres; undefined = full floor height. */
  height?: number;
  /** A sloping top: the heights h0 at plan point p and h1 at q, straight in between (D569). */
  slope?: WallSlope;
}

export interface WallSlope {
  p: Vec2;
  q: Vec2;
  h0: number;
  h1: number;
}

/** The top of a sloping wall above a plan point (the point projected onto its line, held at the ends). */
export function slopeTop(slope: WallSlope, x: number, z: number): number {
  const dx = slope.q[0] - slope.p[0];
  const dz = slope.q[1] - slope.p[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - slope.p[0]) * dx + (z - slope.p[1]) * dz) / l2)) : 0;
  return slope.h0 + (slope.h1 - slope.h0) * t;
}

export interface WallOptions {
  exterior: number;
  interior: number;
  /** Vertices closer than this are merged (metres). */
  eps?: number;
}

export interface WallResult {
  walls: Wall[];
  /** Room pairs that overlap along an edge in the same direction (rooms drawn on top of each other). */
  warnings: string[];
  /** Room pairs whose shared wall is left out ("no wall"): they form one space, also for the light. */
  open: [string, string][];
  /** The room edges of each wall left out by a height of 0 (the editor shows and lifts it from either room, #1151). */
  noWalls: WallSource[][];
}

interface Segment {
  u: number;
  v: number;
  room: string;
  edge: number;
  t0: number;
  t1: number;
}

interface Draft {
  free?: string;
  height?: number;
  slope?: WallSlope;
  a: number;
  b: number;
  left: number;
  right: number;
  exterior: boolean;
  roomLeft: string | null;
  roomRight: string | null;
  sources: WallSource[];
}

const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const add = (p: Vec2, q: Vec2): Vec2 => [p[0] + q[0], p[1] + q[1]];
const mul = (p: Vec2, k: number): Vec2 => [p[0] * k, p[1] * k];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const cross = (p: Vec2, q: Vec2): number => p[0] * q[1] - p[1] * q[0];
const len = (p: Vec2): number => Math.hypot(p[0], p[1]);
const unit = (p: Vec2): Vec2 => {
  const l = len(p) || 1;
  return [p[0] / l, p[1] / l];
};
const leftNormal = (d: Vec2): Vec2 => [-d[1], d[0]];
const rightNormal = (d: Vec2): Vec2 => [d[1], -d[0]];

export function generateWalls(rooms: readonly Room[], options: WallOptions, free: readonly FreeWall[] = []): WallResult {
  const eps = options.eps ?? 0.005;
  const warnings: string[] = [];
  const freeWalls = free.filter((w) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) > 0.05);

  // 1. canonical vertices (merge points closer than eps)
  const verts: Vec2[] = [];
  const vertexId = (p: Vec2): number => {
    for (let i = 0; i < verts.length; i++) {
      if (Math.abs(verts[i][0] - p[0]) <= eps && Math.abs(verts[i][1] - p[1]) <= eps) return i;
    }
    verts.push([p[0], p[1]]);
    return verts.length - 1;
  };

  // 2. room edges in counter-clockwise order, remembering the stored edge they came from
  interface Edge {
    u: number;
    v: number;
    room: string;
    edge: number;
    /** true when u is points[edge] (stored order), false when the room was stored clockwise */
    forward: boolean;
  }
  const edges: Edge[] = [];
  for (const room of rooms) {
    const pts = room.points;
    if (pts.length < 3 || Math.abs(signedArea(pts)) < 1e-6) continue;
    const ccw = signedArea(pts) > 0;
    const ids = pts.map(vertexId);
    for (let i = 0; i < pts.length; i++) {
      const s = ids[i];
      const e = ids[(i + 1) % pts.length];
      if (s === e) continue;
      edges.push(ccw ? { u: s, v: e, room: room.id, edge: i, forward: true } : { u: e, v: s, room: room.id, edge: i, forward: false });
    }
  }

  // free walls: their ends are vertices too, so a room edge they touch is split there (T-junction)
  const freeIds = freeWalls.map((w) => [vertexId(w.a), vertexId(w.b)] as const);
  // split points set by hand on room edges: vertices as well, and the wall never merges back across them
  const splitNodes = new Set<number>();
  for (const room of rooms) {
    const pts = room.points;
    if (pts.length < 3) continue;
    (room.wall_splits ?? []).forEach((list, i) => {
      if (!list || i >= pts.length) return;
      const a = pts[i];
      const d = sub(pts[(i + 1) % pts.length], a);
      const l = len(d);
      for (const t of list) if (t > eps && t < l - eps) splitNodes.add(vertexId(add(a, mul(d, t / l))));
    });
  }

  // 3. split edges at vertices lying on them
  const segments: Segment[] = [];
  for (const e of edges) {
    const p = verts[e.u];
    const q = verts[e.v];
    const d = sub(q, p);
    const l = len(d);
    const dir = mul(d, 1 / l);
    const cuts: { t: number; id: number }[] = [];
    for (let i = 0; i < verts.length; i++) {
      if (i === e.u || i === e.v) continue;
      const w = sub(verts[i], p);
      const t = dot(w, dir);
      if (t <= eps || t >= l - eps) continue;
      if (Math.abs(cross(dir, w)) <= eps) cuts.push({ t, id: i });
    }
    cuts.sort((x, y) => x.t - y.t);
    const stops = [{ t: 0, id: e.u }, ...cuts, { t: l, id: e.v }];
    for (let k = 0; k + 1 < stops.length; k++) {
      const s = stops[k];
      const n = stops[k + 1];
      // distances along the stored edge: measured from the stored start point
      const t0 = e.forward ? s.t : l - n.t;
      const t1 = e.forward ? n.t : l - s.t;
      segments.push({ u: s.id, v: n.id, room: e.room, edge: e.edge, t0, t1 });
    }
  }

  // 4. pair segments: two rooms in opposite directions -> interior wall, one room -> exterior wall
  const groups = new Map<string, Segment[]>();
  for (const s of segments) {
    const key = s.u < s.v ? `${s.u}-${s.v}` : `${s.v}-${s.u}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = []));
    g.push(s);
  }
  const src = (s: Segment): WallSource => ({ room_id: s.room, edge: s.edge, t0: s.t0, t1: s.t1 });
  // the height set on a segment's edge; a split edge may carry one height per part (in order along the edge)
  const partsOf = new Map<string, number[]>();
  for (const s of segments) {
    const key = `${s.room}:${s.edge}`;
    partsOf.set(key, [...(partsOf.get(key) ?? []), s.t0].sort((a, b) => a - b));
  }
  const heightSet = (s: Segment): number | null | undefined => {
    const h = rooms.find((r) => r.id === s.room)?.wall_heights?.[s.edge];
    if (!Array.isArray(h)) return h;
    const parts = partsOf.get(`${s.room}:${s.edge}`) ?? [];
    return h[parts.indexOf(s.t0)] ?? null;
  };
  // a wall's own height: the lowest one set on its room edges (shared walls take the lower setting)
  const heightOf = (list: Segment[]): number | undefined => {
    const hs = list.map(heightSet).filter((h): h is number => typeof h === "number" && h > 0);
    if (hs.length) return Math.min(...hs);
    // rooms with a ceiling of their own (#30): the wall reaches the taller of its rooms; a room without one
    // keeps the full floor height
    const cs = list.map((s) => rooms.find((r) => r.id === s.room)?.ceiling_height);
    return cs.every((c): c is number => typeof c === "number" && c > 0) ? Math.max(...cs) : undefined;
  };
  // a thickness set on a room edge (D149); a shared wall takes the thicker setting of its two rooms
  const thickOf = (list: Segment[]): number | undefined => {
    const ts = list.map((s) => rooms.find((r) => r.id === s.room)?.wall_thickness?.[s.edge]).filter((t): t is number => typeof t === "number" && t > 0);
    return ts.length ? Math.max(...ts) : undefined;
  };
  // a sloping wall (D569): set on one of its room edges, as a line in the plan with its two heights
  const slopeOf = (list: Segment[]): WallSlope | undefined => {
    for (const s of list) {
      const room = rooms.find((r) => r.id === s.room);
      const sl = room?.wall_slopes?.[s.edge];
      if (!room || !sl) continue;
      const p = room.points[s.edge];
      const q = room.points[(s.edge + 1) % room.points.length];
      return { p: [p[0], p[1]], q: [q[0], q[1]], h0: Math.max(0.05, sl[0]), h1: Math.max(0.05, sl[1]) };
    }
    return undefined;
  };
  // a height of 0 on an edge: no wall there at all (an open floor plan whose rooms share one space)
  const noWall = (list: Segment[]): boolean => list.some((s) => heightSet(s) === 0);
  // its height, or a slope and the height of its higher end
  const withSlope = (list: Segment[]): { height?: number; slope?: WallSlope } => {
    const slope = slopeOf(list);
    return slope ? { height: Math.max(slope.h0, slope.h1), slope } : { height: heightOf(list) };
  };
  const open: [string, string][] = [];
  const noWalls: WallSource[][] = [];
  let drafts: Draft[] = [];
  for (const g of groups.values()) {
    const first = g[0];
    const partner = g.find((s) => s !== first && s.u === first.v && s.v === first.u && s.room !== first.room);
    for (const s of g) {
      if (s !== first && s !== partner && s.room !== first.room) warnings.push(`overlap:${first.room}:${s.room}`);
    }
    if (noWall(partner ? [first, partner] : [first])) {
      if (partner) open.push([first.room, partner.room]);
      noWalls.push(partner ? [src(first), src(partner)] : [src(first)]);
      continue;
    }
    if (partner) {
      const t = thickOf([first, partner]) ?? options.interior;
      drafts.push({
        a: first.u,
        b: first.v,
        left: t / 2,
        right: t / 2,
        exterior: false,
        roomLeft: first.room,
        roomRight: partner.room,
        sources: [src(first), src(partner)],
        ...withSlope([first, partner]),
      });
    } else {
      drafts.push({
        a: first.u,
        b: first.v,
        left: 0,
        right: thickOf([first]) ?? options.exterior,
        exterior: true,
        roomLeft: first.room,
        roomRight: null,
        sources: [src(first)],
        ...withSlope([first]),
      });
    }
  }

  // an interior wall that continues an outer wall in line sits flush with the outer wall's inner face on
  // the room they share, instead of standing half its thickness into that room (#179)
  const dir = (d: Draft): Vec2 => unit(sub(verts[d.b], verts[d.a]));
  for (const d of drafts) {
    if (d.exterior || d.free) continue;
    const sides = new Set<"left" | "right">();
    for (const node of [d.a, d.b]) {
      for (const e of drafts) {
        if (!e.exterior || e.free || (e.a !== node && e.b !== node)) continue;
        if (Math.abs(cross(dir(d), dir(e))) > 1e-6) continue;
        if (e.roomLeft === d.roomLeft) sides.add("left");
        else if (e.roomLeft === d.roomRight) sides.add("right");
      }
    }
    if (sides.size !== 1) continue;
    const t = d.left + d.right;
    if (sides.has("left")) {
      d.left = 0;
      d.right = t;
    } else {
      d.left = t;
      d.right = 0;
    }
  }

  // … and the interior walls going on in the same line follow it to the same side: with only the first stretch moved,
  // the wall jumped by half its thickness at the next junction – a corner that is not there, in plain view where the
  // rooms beside it are open to each other (#1326). Where both ends ask for different sides a wall stays in the middle
  const shifted = new Map<Draft, 1 | -1>();
  for (const d of drafts) if (!d.exterior && !d.free && d.left + d.right > 0 && (d.left === 0 || d.right === 0)) shifted.set(d, d.left === 0 ? -1 : 1);
  for (let again = true; again; ) {
    again = false;
    for (const d of drafts) {
      if (d.exterior || d.free || shifted.has(d) || d.left !== d.right || d.left <= 0) continue;
      const asked = new Set<1 | -1>();
      for (const node of [d.a, d.b]) {
        // the walls going on in line at this end: one of them moved, and none standing in the middle beside it
        const inLine = drafts.filter((e) => e !== d && !e.free && (e.a === node || e.b === node) && Math.abs(cross(dir(d), dir(e))) <= 1e-6);
        if (inLine.length !== 1 || inLine[0].exterior) continue;
        const side = shifted.get(inLine[0]);
        if (!side) continue;
        // the same side in the plan: the other way round when the two run against each other
        const along = dir(d)[0] * dir(inLine[0])[0] + dir(d)[1] * dir(inLine[0])[1];
        asked.add(along > 0 ? side : (-side as 1 | -1));
      }
      if (asked.size !== 1) continue;
      const t = d.left + d.right;
      const side = [...asked][0];
      d.left = side === 1 ? t : 0;
      d.right = side === 1 ? 0 : t;
      shifted.set(d, side);
      again = true;
    }
  }

  // free walls: interior walls of the room they stand in (the same room on both sides)
  freeWalls.forEach((w, i) => {
    const [ia, ib] = freeIds[i];
    if (ia === ib) return;
    const mid: Vec2 = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    const room = rooms.find((r) => r.points.length >= 3 && pointInPolygon(mid, r.points))?.id ?? null;
    const half = (w.thickness ?? options.interior) / 2;
    const height = typeof w.height === "number" && w.height > 0 ? w.height : undefined;
    // a sloping free wall (#834): the same slope as a room edge's, from end a to end b
    const sl = w.slope;
    const slope: WallSlope | undefined = sl ? { p: [w.a[0], w.a[1]], q: [w.b[0], w.b[1]], h0: Math.max(0.05, sl[0]), h1: Math.max(0.05, sl[1]) } : undefined;
    drafts.push({ free: w.id, a: ia, b: ib, left: half, right: half, exterior: false, roomLeft: room, roomRight: room, sources: [], ...(slope ? { height: Math.max(slope.h0, slope.h1), slope } : { height }) });
  });

  // 5. merge collinear runs through nodes where nothing else meets (never across a split point)
  drafts = mergeCollinear(drafts, verts, splitNodes);

  // 6. mitred footprints
  const corners = computeCorners(drafts, verts);
  const walls: Wall[] = drafts.map((w, i) => {
    const a = verts[w.a];
    const b = verts[w.b];
    const ca = corners.get(`${i}:a`)!;
    const cb = corners.get(`${i}:b`)!;
    // at b the outgoing direction is reversed, so its left corner lies on the wall's right face
    const footprint = cleanPolygon([ca.right, cb.left, b, cb.right, ca.left, a], 1e-6);
    return {
      id: wallId(a, b),
      a: [a[0], a[1]],
      b: [b[0], b[1]],
      left: w.left,
      right: w.right,
      exterior: w.exterior,
      roomLeft: w.roomLeft,
      roomRight: w.roomRight,
      sources: w.sources,
      footprint,
      ...(w.free ? { free: w.free } : {}),
      ...(w.height !== undefined ? { height: w.height } : {}),
      ...(w.slope ? { slope: w.slope } : {}),
    };
  });
  return { walls, warnings: [...new Set(warnings)], open, noWalls };
}

function wallId(a: Vec2, b: Vec2): string {
  const r = (x: number) => Math.round(x * 100);
  const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return `w_${r(p[0])}_${r(p[1])}_${r(q[0])}_${r(q[1])}`;
}

function flip(w: Draft): Draft {
  return { ...w, a: w.b, b: w.a, left: w.right, right: w.left, roomLeft: w.roomRight, roomRight: w.roomLeft };
}

function mergeCollinear(drafts: Draft[], verts: Vec2[], fixed: ReadonlySet<number> = new Set()): Draft[] {
  const list = drafts.slice();
  let merged = true;
  while (merged) {
    merged = false;
    const incident = new Map<number, number[]>();
    list.forEach((w, i) => {
      for (const n of [w.a, w.b]) {
        let l = incident.get(n);
        if (!l) incident.set(n, (l = []));
        l.push(i);
      }
    });
    for (const [node, ids] of incident) {
      if (ids.length !== 2 || fixed.has(node)) continue;
      let w1 = list[ids[0]];
      let w2 = list[ids[1]];
      // turned round only to line them up: when both were, the joined wall is turned back (an outer wall keeps
      // its room on the left, else a blind on it was drawn inside the room)
      const turned = w1.b !== node && w2.a !== node;
      if (w1.b !== node) w1 = flip(w1);
      if (w2.a !== node) w2 = flip(w2);
      if (w1.a === w2.b) continue; // two walls forming a closed loop
      const d1 = unit(sub(verts[w1.b], verts[w1.a]));
      const d2 = unit(sub(verts[w2.b], verts[w2.a]));
      if (Math.abs(cross(d1, d2)) > 1e-6 || dot(d1, d2) <= 0) continue;
      if (
        w1.free ||
        w2.free ||
        w1.height !== w2.height ||
        !!w1.slope ||
        !!w2.slope ||
        w1.exterior !== w2.exterior ||
        w1.roomLeft !== w2.roomLeft ||
        w1.roomRight !== w2.roomRight ||
        Math.abs(w1.left - w2.left) > 1e-9 ||
        Math.abs(w1.right - w2.right) > 1e-9
      ) {
        continue;
      }
      const lined: Draft = { ...w1, b: w2.b, sources: joinSources(w1.sources, w2.sources) };
      const joined = turned ? flip(lined) : lined;
      const keep = list.filter((_, i) => i !== ids[0] && i !== ids[1]);
      keep.push(joined);
      list.length = 0;
      list.push(...keep);
      merged = true;
      break;
    }
  }
  return list;
}

/** Concatenate sources, joining consecutive pieces of the same room edge. */
function joinSources(a: WallSource[], b: WallSource[]): WallSource[] {
  const out = a.map((s) => ({ ...s }));
  for (const s of b) {
    const same = out.find((o) => o.room_id === s.room_id && o.edge === s.edge && (Math.abs(o.t1 - s.t0) < 1e-6 || Math.abs(s.t1 - o.t0) < 1e-6));
    if (same) {
      same.t0 = Math.min(same.t0, s.t0);
      same.t1 = Math.max(same.t1, s.t1);
    } else {
      out.push({ ...s });
    }
  }
  return out;
}

interface EndCorners {
  left: Vec2;
  right: Vec2;
}

/** Corner points for every wall end ("<index>:a" / "<index>:b"), expressed in outgoing direction. */
function computeCorners(drafts: Draft[], verts: Vec2[]): Map<string, EndCorners> {
  interface Out {
    key: string;
    d: Vec2;
    left: number;
    right: number;
    angle: number;
  }
  const byNode = new Map<number, Out[]>();
  drafts.forEach((w, i) => {
    const d = unit(sub(verts[w.b], verts[w.a]));
    const outs: [number, Out][] = [
      [w.a, { key: `${i}:a`, d, left: w.left, right: w.right, angle: Math.atan2(d[1], d[0]) }],
      [w.b, { key: `${i}:b`, d: mul(d, -1), left: w.right, right: w.left, angle: Math.atan2(-d[1], -d[0]) }],
    ];
    for (const [node, o] of outs) {
      let l = byNode.get(node);
      if (!l) byNode.set(node, (l = []));
      l.push(o);
    }
  });

  const result = new Map<string, EndCorners>();
  for (const [node, outs] of byNode) {
    const p = verts[node];
    outs.sort((x, y) => x.angle - y.angle);
    const square = (o: Out): EndCorners => ({
      left: add(p, mul(leftNormal(o.d), o.left)),
      right: add(p, mul(rightNormal(o.d), o.right)),
    });
    for (const o of outs) result.set(o.key, square(o));
    if (outs.length < 2) continue;
    const limit = 4 * Math.max(...outs.map((o) => Math.max(o.left, o.right))) + 1e-9;
    for (let k = 0; k < outs.length; k++) {
      // the sector between o (counter-clockwise) and n is bounded by o's left face and n's right face
      const o = outs[k];
      const n = outs[(k + 1) % outs.length];
      const po = add(p, mul(leftNormal(o.d), o.left));
      const pn = add(p, mul(rightNormal(n.d), n.right));
      const c = cross(o.d, n.d);
      if (Math.abs(c) < 1e-4) continue; // straight continuation or overlap: square ends already set
      const t = cross(sub(pn, po), n.d) / c;
      const corner = add(po, mul(o.d, t));
      if (len(sub(corner, p)) > limit) continue; // very sharp angle: keep square ends
      result.get(o.key)!.left = corner;
      result.get(n.key)!.right = corner;
    }
  }
  return result;
}

/** Remove duplicate and collinear points. */
function cleanPolygon(points: Vec2[], eps: number): Vec2[] {
  let pts = points.filter((p, i) => len(sub(p, points[(i + 1) % points.length])) > eps);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i + pts.length - 1) % pts.length];
      const cur = pts[i];
      const next = pts[(i + 1) % pts.length];
      const d1 = sub(cur, prev);
      const d2 = sub(next, cur);
      if (Math.abs(cross(unit(d1), unit(d2))) < 1e-7 && dot(d1, d2) > 0) {
        pts = pts.filter((_, j) => j !== i);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** Point on a stored room edge, `offset` metres from points[edge]. */
export function pointOnRoomEdge(room: Room, edge: number, offset: number): Vec2 {
  const p = room.points[edge];
  const q = room.points[(edge + 1) % room.points.length];
  const d = unit(sub(q, p));
  return add(p, mul(d, offset));
}

/** How many of three points just beside a free wall lie in a room, on its left and on its right (as drawn a -> b). */
function freeWallSides(wall: Pick<Wall, "a" | "b" | "left" | "right">, rooms: readonly Room[]): { left: number; right: number } {
  const d = sub(wall.b, wall.a);
  const n = leftNormal(unit(d));
  const inRoom = (p: Vec2) => rooms.some((r) => r.points.length >= 3 && pointInPolygon(p, r.points));
  let left = 0;
  let right = 0;
  for (const t of [0.2, 0.5, 0.8]) {
    const p = add(wall.a, mul(d, t));
    if (inRoom(add(p, mul(n, wall.left + 0.2)))) left++;
    if (inRoom(sub(p, mul(n, wall.right + 0.2)))) right++;
  }
  return { left, right };
}

/**
 * A free wall drawn as an outer wall: rooms on one side only, the other side open. Returns the side of the
 * rooms as seen along a -> b (true = left), or null for a wall with rooms on both sides or on neither.
 */
export function freeWallRoomLeft(wall: Pick<Wall, "a" | "b" | "left" | "right">, rooms: readonly Room[]): boolean | null {
  const { left, right } = freeWallSides(wall, rooms);
  if (left >= 2 && right === 0) return true;
  if (right >= 2 && left === 0) return false;
  return null;
}

/**
 * An opening in a free wall drawn as an outer wall: whether its room side is the other one than the wall's left as
 * drawn. 3D takes the side with the rooms as "inside" (#542); the plan and the camera spot must agree with it, or a
 * door in a wall drawn from left to right along the house's front swings and hangs the other way round (#1225).
 */
export function freeOpeningTurned(o: Pick<Opening, "wall">, rooms: readonly Room[], free: readonly FreeWall[], interior: number): boolean {
  const w = o.wall ? free.find((x) => x.id === o.wall) : undefined;
  if (!w || Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) < 0.05) return false;
  const half = (w.thickness ?? interior) / 2;
  return freeWallRoomLeft({ a: w.a, b: w.b, left: half, right: half }, rooms) === false;
}

/**
 * The line an opening sits on, as a room and an edge: the edge of its room, or for an opening in a
 * free wall a virtual triangle room whose edge 0 is the free wall (the room side is its left).
 */
export function openingHost(o: Pick<Opening, "room_id" | "edge" | "wall">, rooms: readonly Room[], free: readonly FreeWall[]): { room: Room; edge: number } | null {
  if (o.wall) {
    const w = free.find((x) => x.id === o.wall);
    if (!w || Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) < 0.05) return null;
    const d = unit(sub(w.b, w.a));
    const room = { id: o.room_id, name: "", area_id: null, points: [w.a, w.b, add(w.a, [-d[1], d[0]])] } as unknown as Room;
    return { room, edge: 0 };
  }
  const room = rooms.find((r) => r.id === o.room_id);
  return room && o.edge < room.points.length ? { room, edge: o.edge } : null;
}

/** Locate an opening in the generated walls (see openingHost): the wall and the distance from wall.a. */
export function locateOpening(walls: readonly Wall[], o: Pick<Opening, "wall" | "offset">, host: { room: Room; edge: number }): { wall: Wall; s: number } | null {
  if (!o.wall) return locateOnWalls(walls, host.room, host.edge, o.offset);
  const wall = walls.find((w) => w.free === o.wall);
  if (!wall) return null;
  const p = pointOnRoomEdge(host.room, 0, o.offset);
  return { wall, s: dot(sub(p, wall.a), unit(sub(wall.b, wall.a))) };
}

/**
 * Whether an opening leads outside: it sits in an outer wall, not between two rooms (#1440, #1439). In a free wall
 * only rooms on both sides make it an inner one; a free wall drawn along the house's outside (#542) or a garden wall
 * leads outside. One that cannot be placed counts as outside, as before.
 */
export function openingLeadsOutside(walls: readonly Wall[], o: Pick<Opening, "room_id" | "edge" | "wall" | "offset">, rooms: readonly Room[], free: readonly FreeWall[]): boolean {
  if (o.wall) {
    const w = walls.find((x) => x.free === o.wall);
    if (!w) return true;
    const { left, right } = freeWallSides(w, rooms);
    return !(left >= 2 && right >= 2);
  }
  const host = openingHost(o, rooms, free);
  return (host && locateOpening(walls, o, host)?.wall.exterior) ?? true;
}

/**
 * The wall that carries on an outer wall in a straight line past one of its ends (`atEnd`: past b), where two
 * rooms meet without a wall between them: same direction and thickness, and no other wall meeting there. An
 * opening may reach across such a transition (#624).
 */
export function wallContinuation(walls: readonly Wall[], wall: Wall, atEnd: boolean): Wall | null {
  // also an inner wall that one room splits with an extra corner on a straight line (a door wider than the piece, 2.0.6)
  if (wall.free) return null;
  const p = atEnd ? wall.b : wall.a;
  const ax = unit(sub(wall.b, wall.a));
  const at = (q: Vec2) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-3;
  let next: Wall | null = null;
  for (const w of walls) {
    if (w === wall || !(at(w.a) || at(w.b))) continue;
    // any other wall meeting at the transition (a partition, a corner) ends the reach
    if (next || w.exterior !== wall.exterior || w.free || !at(atEnd ? w.a : w.b) || dot(unit(sub(w.b, w.a)), ax) < 0.9999) return null;
    if (Math.abs(w.left - wall.left) > 1e-3 || Math.abs(w.right - wall.right) > 1e-3) return null;
    next = w;
  }
  return next;
}

/**
 * How far an opening on a room edge may reach past the edge's start and end: the length of the wall carrying
 * on across a transition without a wall (see wallContinuation), 0 elsewhere.
 */
export function edgeReach(walls: readonly Wall[], room: Room, edge: number): [number, number] {
  const len = Math.hypot(room.points[(edge + 1) % room.points.length][0] - room.points[edge][0], room.points[(edge + 1) % room.points.length][1] - room.points[edge][1]);
  return ([0, len] as const).map((t) => {
    const hit = locateOnWalls(walls, room, edge, t);
    if (!hit) return 0;
    const l = Math.hypot(hit.wall.b[0] - hit.wall.a[0], hit.wall.b[1] - hit.wall.a[1]);
    // the edge's end must be the wall's end on that side
    const atEnd = hit.s > l / 2;
    if (Math.abs(hit.s - (atEnd ? l : 0)) > 1e-3) return 0;
    const next = wallContinuation(walls, hit.wall, atEnd);
    return next ? Math.hypot(next.b[0] - next.a[0], next.b[1] - next.a[1]) : 0;
  }) as [number, number];
}

/** Locate a position on a room edge in the generated walls: the wall and the distance from wall.a. */
export function locateOnWalls(walls: readonly Wall[], room: Room, edge: number, offset: number): { wall: Wall; s: number } | null {
  for (const wall of walls) {
    const hit = wall.sources.find((s) => s.room_id === room.id && s.edge === edge && offset >= s.t0 - 1e-6 && offset <= s.t1 + 1e-6);
    if (!hit) continue;
    const p = pointOnRoomEdge(room, edge, offset);
    return { wall, s: dot(sub(p, wall.a), unit(sub(wall.b, wall.a))) };
  }
  return null;
}

/**
 * Where a wall switch or socket is drawn (#593): a plate whose centre lies inside a wall (dropped onto the wall in
 * the plan) moves out onto the wall face it looks at, and on a wall lower than its mount height it comes down so it
 * stays on the wall (its bottom at most 10 cm under the wall top). An explicit mount height is kept. `base` is its
 * mount height (mountBase); returns the plan position and the bottom height to draw it at.
 */
export function placeWallPlate(
  walls: readonly Wall[],
  f: { x: number; z: number; rotation: number; d: number; h: number; mount_y?: number | null },
  floorHeight: number,
  base: number,
): { x: number; z: number; y: number } {
  const a = (f.rotation * Math.PI) / 180;
  const front: Vec2 = [-Math.sin(a), Math.cos(a)];
  const d = Math.max(0.005, f.d);
  let best: { x: number; z: number; top: number; off: number } | null = null;
  for (const w of walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len < 0.05) continue;
    const u: Vec2 = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const s = (f.x - w.a[0]) * u[0] + (f.z - w.a[1]) * u[1];
    if (s < -0.02 || s > len + 0.02) continue;
    // signed distance from the wall line towards its left face
    const n: Vec2 = [-u[1], u[0]];
    const t = (f.x - w.a[0]) * n[0] + (f.z - w.a[1]) * n[1];
    // the face the plate looks out of: its front points away from the wall
    const side = front[0] * n[0] + front[1] * n[1] >= 0 ? 1 : -1;
    if (Math.abs(front[0] * n[0] + front[1] * n[1]) < 0.5) continue;
    const face = side > 0 ? w.left : -w.right;
    const inside = t > -w.right - 1e-4 && t < w.left + 1e-4;
    // on that face already (its back on the wall) or buried in the wall
    const off = Math.abs(t - (face + side * (d / 2)));
    if (!inside && off > 0.03) continue;
    if (best && off >= best.off) continue;
    const px = w.a[0] + u[0] * s;
    const pz = w.a[1] + u[1] * s;
    const at = inside ? face + side * (d / 2) : t;
    const top = w.slope ? slopeTop(w.slope, f.x, f.z) : Math.min(floorHeight, w.height ?? floorHeight);
    best = { x: px + n[0] * at, z: pz + n[1] * at, top, off };
  }
  if (!best) return { x: f.x, z: f.z, y: base };
  const y = f.mount_y == null ? Math.max(0.02, Math.min(base, best.top - 0.1, best.top - f.h - 0.02)) : base;
  return { x: best.x, z: best.z, y };
}
