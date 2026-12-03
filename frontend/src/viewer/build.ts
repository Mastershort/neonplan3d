// Builds merged, vertex-coloured geometry for one floor: room floors with material patterns, walls
// with door and window openings, edge lines and baked wall shadows.
//
// Walls are grouped into buckets by the direction they face. Every vertex carries a "fold" value and a
// shader patch (see fold.ts) decides per bucket: in the cut view the upper parts disappear; in the tall
// view the walls turned towards the camera are drawn as tinted glass instead.
//   fold = -1        always visible, never glass (furniture, lines of the lower part)
//   fold = b         upper wall part: visible while bucket b stands
//   fold = 16 + b    cut edge: visible while bucket b is cut
//   fold = 32 + b    lower wall part: always visible, glass when the bucket is
//   fold = 48 + b    top face of the lower part at the cut height: visible while bucket b is cut

import { Color, type BufferGeometry } from "three";
import type { Floor, Furniture, Opening, Room, SolarField, Vec2 } from "../model.ts";
import { furnitureFootprint, GANG_TYPES, groundLevel, isLamp, pointInPolygon, polygonArea, STAIR_TYPES, stairsULayout } from "../model.ts";
import { freeWallRoomLeft, generateWalls, locateOpening, openingHost, placeWallPlate, slopeTop, wallContinuation, type Wall } from "../geometry/walls.ts";
import { clipConvex, isConvex } from "../geometry/area.ts";
import { holeInRoom, insetHole, mergeHoles } from "../geometry/holes.ts";
import { pushFurniture } from "./furniture.ts";
import { mountBase, packItem, type PackItem } from "../packs.ts";
import { fitParts } from "../pack-scale.ts";
import { pushOutdoor } from "./outdoor.ts";
import { pushSurroundings } from "./surroundings.ts";
import type { PlacedSurroundings } from "../surroundings.ts";
import { pushModules } from "./roof.ts";
import type { RoofFace } from "../solar.ts";
import { cutAbove, cutLinesAbove, FURN_OFFSET, ALWAYS, CAP_OFFSET, CUT_OFFSET, DECOR_OFFSET, EDGE_BASE, EDGE_CUT, EDGE_SOFT, EDGE_TOP, GeoBuffer, LineBuffer, LOWER_OFFSET, pushPrism, triangulate } from "./geo.ts";
import { cutTopColor, facadeColor, hexColor, naturalPalette, palette } from "./palette.ts";

export { ALWAYS, CUT_OFFSET, GeoBuffer, LineBuffer, pushPrism, shade } from "./geo.ts";

export const NEON = palette({
  floor: 0x0e1629,
  slab: 0x0a1120,
  wall: 0x131d31,
  wallTop: 0x14303f,
  edge: 0x37e0ff,
  edgeSoft: 0x5b7cff,
}, { floor: 0xd9d3c9, slab: 0xc9c3b9, wall: 0xf0ede8, get wallTop() { return cutTopColor() ?? 0xf7f5f1; }, edge: 0x37e0ff, edgeSoft: 0x5b7cff });

/** Floor tint and pattern tile (column, row in the pattern atlas) per floor material. */
export const FLOOR_LOOK: Record<string, { color: number; tile: [number, number] }> = palette({
  wood: { color: 0x111a2e, tile: [0, 0] },
  oak: { color: 0x131b2d, tile: [1, 0] },
  tiles: { color: 0x0e182f, tile: [2, 0] },
  carpet: { color: 0x10152b, tile: [0, 1] },
  stone: { color: 0x0f172b, tile: [1, 1] },
  concrete: { color: 0x111827, tile: [2, 1] },
}, { wood: { color: 0xb3885f, tile: [0, 0] }, oak: { color: 0xc9a47c, tile: [1, 0] }, tiles: { color: 0xdedbd5, tile: [2, 0] }, carpet: { color: 0xb8b2aa, tile: [0, 1] }, stone: { color: 0xcdc7be, tile: [1, 1] }, concrete: { color: 0xbabcbe, tile: [2, 1] } });

/** Opening resolved onto its wall, as needed for frames, sashes and blinds. */
export interface OpeningInfo {
  /** In a wall of decoration (fold kind 5): gone with it while its floor is open. */
  decor?: boolean;
  opening: Opening;
  /** Fold bucket of the wall it sits in. */
  bucket: number;
  /** Start of the opening on the wall axis and the axis direction (x, z). */
  start: Vec2;
  axis: Vec2;
  width: number;
  /** Unit normal pointing into the opening's room. */
  toRoom: Vec2;
  /** Distance from the wall axis to the room-side face and to the other face. */
  faceRoom: number;
  faceOut: number;
  sill: number;
  top: number;
  /** True when the sash hinge is at the start of the opening (as seen along the axis). */
  hingeAtStart: boolean;
  exterior: boolean;
}

export interface FloorGeometry {
  floor: BufferGeometry;
  /** Triangle ranges of room tops (for picking and highlighting) with their base colour. */
  roomTris: { roomId: string; start: number; end: number; color: number }[];
  /** Openings cut into the floor (stairwells, galleries): the light surface leaves them out. */
  holes: Vec2[][];
  /** Walls (with folding upper parts) and furniture. */
  walls: BufferGeometry;
  /** Water surfaces of pools (see-through: the basin shows below). */
  water: BufferGeometry;
  lines: BufferGeometry;
  /** Multiply layer darkening the floor along walls and under furniture (baked occlusion). */
  shadow: BufferGeometry;
  /** Outward direction (x, z) of each fold bucket; null for interior walls. Index = bucket id. */
  buckets: (Vec2 | null)[];
  openings: OpeningInfo[];
  walls2d: Wall[];
  /** Per wall of walls2d: one of decoration (fold kind 5), e.g. for the light on it. */
  wallDecor: boolean[];
  /** Room pairs joined by "no wall": one space, also for the light. */
  openRooms: [string, string][];
  /** Fold bucket of each wall in walls2d. */
  wallBuckets: number[];
  /** Triangle ranges of furniture in `walls`, for tapping furniture in 3D. */
  furnitureTris: { id: string; start: number; end: number }[];
  /** Under roof slopes: the roof's underside above a plan point, in floor coordinates (null = no roof there). */
  roofUnder?: (x: number, z: number) => number | null;
}

export const SLAB = 0.2;
/**
 * A wall ends under a roof at its underside, but never lower than 5 cm: where the underside lies this far below
 * the floor, even that stub would show above the roof's top face (0.14 m slab), so the wall is left out there.
 */
const BURIED = -0.06;
/** How far the slab under a doorway stays below the floor. */
const DOORWAY_DROP = 0.01;
/** Fold buckets a floor can have (fold = 16 · kind + bucket, one bit each in the shader's masks). */
const MAX_BUCKETS = 16;
/** Outer walls facing within this angle of each other share a bucket (radians, 1°). */
const SAME_FACING = Math.PI / 180;

const turnBetween = (a: number, b: number) => Math.abs(((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

/**
 * Outer walls grouped by the direction they face (#1189): walls within 1° share a group, whose direction is the
 * length-weighted mean of theirs. More directions than `max` (a round tower): the two closest groups are merged
 * until they fit. Returns each group's outward unit normal and each wall's group.
 */
export function facingGroups(walls: { out: Vec2; len: number }[], max: number): { normals: Vec2[]; of: number[] } {
  const groups: { x: number; z: number; ang: number; ids: number[] }[] = [];
  const add = (g: (typeof groups)[number], x: number, z: number) => {
    g.x += x;
    g.z += z;
    g.ang = Math.atan2(g.z, g.x);
  };
  walls.forEach((w, i) => {
    const ang = Math.atan2(w.out[1], w.out[0]);
    const x = w.out[0] * Math.max(w.len, 1e-3);
    const z = w.out[1] * Math.max(w.len, 1e-3);
    const g = groups.find((g) => turnBetween(g.ang, ang) < SAME_FACING);
    if (g) {
      add(g, x, z);
      g.ids.push(i);
    } else groups.push({ x, z, ang, ids: [i] });
  });
  while (groups.length > max) {
    let [bi, bj, gap] = [0, 1, Infinity];
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const d = turnBetween(groups[i].ang, groups[j].ang);
        if (d < gap) [bi, bj, gap] = [i, j, d];
      }
    const [gone] = groups.splice(bj, 1);
    add(groups[bi], gone.x, gone.z);
    groups[bi].ids.push(...gone.ids);
  }
  const of: number[] = [];
  groups.forEach((g, gi) => g.ids.forEach((i) => (of[i] = gi)));
  return { normals: groups.map((g) => [g.x / (Math.hypot(g.x, g.z) || 1), g.z / (Math.hypot(g.x, g.z) || 1)] as Vec2), of };
}
const SHADOW_WIDTH = 0.42;
const SHADOW_DARK = 0.42;

/** Openings placed on a wall, as spans along its axis (metres from wall.a). */
interface Span {
  s0: number;
  s1: number;
  sill: number;
  top: number;
  info: OpeningInfo;
  /** The part of an opening reaching into the next wall across a transition (#624): cuts it, draws no frame lines. */
  cont?: boolean;
}

/** Distance of a point from a segment. */
function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}

/**
 * Wall colours in the natural palette: a wall side facing into a room takes that room's colour for the nearest of its
 * edges (each side of a wall belongs to its own room), a side facing out takes the facade colour. Undefined while
 * the neon palette is on or nothing is coloured: then every side keeps the wall colour.
 */
export function wallColors(floor: Floor): ((a: Vec2, b: Vec2, nx: number, nz: number) => number | null) | undefined {
  if (!naturalPalette()) return undefined;
  const facade = facadeColor();
  const rooms = floor.rooms.filter((r) => r.points.length >= 3);
  if (facade === null && !rooms.some((r) => r.wall_color || r.wall_colors?.some(Boolean)) && !floor.walls?.some((w) => w.color)) return undefined;
  return (a, b, nx, nz) => {
    // a probe 5 cm in front of the side tells which room it faces
    const p: Vec2 = [(a[0] + b[0]) / 2 + nx * 0.05, (a[1] + b[1]) / 2 + nz * 0.05];
    const room = rooms.find((r) => pointInPolygon(p, r.points));
    if (!room) return facade;
    let best = 0;
    let dist = Infinity;
    room.points.forEach((q, i) => {
      const d = segmentDistance(p, q, room.points[(i + 1) % room.points.length]);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    return hexColor(room.wall_colors?.[best]) ?? hexColor(room.wall_color);
  };
}

export function buildFloorGeometry(
  floor: Floor,
  wallExterior: number,
  wallInterior: number,
  holes: Vec2[][] = [],
  /** Solar fields standing in this floor's garden, with their ground. */
  solar: { face: RoofFace; field: SolarField }[] = [],
  /**
   * The roof's underside above a plan point, relative to this floor (null = no roof there). Walls end
   * there: knee walls at the eaves, gables up to the ridge, inner walls cut by the slope.
   */
  roofUnder?: (x: number, z: number) => number | null,
  /** The neighbourhood from the map, in plan coordinates (only the ground floor carries it). */
  surroundings: PlacedSurroundings | null = null,
  /**
   * Under a dormer: how high a wall whose own top is `top` rises there, relative to this floor (null = not above its
   * top). The roof above still cuts it (#1156).
   */
  roofRise?: (x: number, z: number, top: number) => number | null,
  /** The rooms that are decoration (only in the views; the editor works on them). */
  decorRooms: ReadonlySet<string> = new Set(),
): FloorGeometry {
  const { walls, open: openRooms } = generateWalls(floor.rooms, { exterior: wallExterior, interior: wallInterior }, floor.walls ?? []);
  // decoration (a neighbour's flat): a wall touching nothing but it, the wall's edges and openings and the furniture in
  // it are of fold kind 5 – solid in the house view, gone while the floor is open; a wall shared with a room of one's
  // own is that room's
  const decorWall = (w: Wall) => !w.free && w.roomLeft !== null && decorRooms.has(w.roomLeft) && (w.roomRight === null || decorRooms.has(w.roomRight));
  const inDecor = (x: number, z: number) => floor.rooms.some((r) => decorRooms.has(r.id) && r.points.length >= 3 && pointInPolygon([x, z], r.points));
  // the top of a wall at a point: its own height (a sloping wall's at that point; under a dormer up to where the
  // dormer's front starts, #1156), or the roof above when lower
  const topAt = (x: number, z: number, H: number, wall?: Wall): number => {
    let own = wall?.slope ? Math.min(H, slopeTop(wall.slope, x, z)) : H;
    const up = roofRise && roofUnder && !wall?.slope ? roofRise(x, z, H) : null;
    if (up !== null && up > own) own = up;
    const r = roofUnder ? roofUnder(x, z) : null;
    return r === null ? own : Math.max(0.05, Math.min(own, r));
  };
  // the highest a wall rises anywhere under a dormer (#1156): its pieces reach up to there, the roof cuts them
  const reachOf = (wall: Wall, H: number): number => {
    if (!roofRise || !roofUnder || wall.slope) return H;
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    const n = Math.max(2, Math.ceil(len / 0.1) + 1);
    const probes: Vec2[] = [...wall.footprint, ...Array.from({ length: n }, (_, i): Vec2 => [wall.a[0] + ((wall.b[0] - wall.a[0]) * i) / (n - 1), wall.a[1] + ((wall.b[1] - wall.a[1]) * i) / (n - 1)])];
    let top = H;
    for (const [x, z] of probes) top = Math.max(top, roofRise(x, z, H) ?? H);
    return top;
  };
  // a wall under a roof that lies below this floor's own level there (the corner of a room beside a hip, #638):
  // even the shortest stub would stand out above the roof's top face, so nothing is built there
  const buried = (x: number, z: number): boolean => {
    const r = roofUnder ? roofUnder(x, z) : null;
    return r !== null && r < BURIED;
  };
  // the part of a wall step the roof leaves standing: a wall along the eaves of a high attic floor can run under
  // the slope across its thickness – the outer face below the roof's top, the inner face above – and its outer
  // edge stood out of the roof as a step along the whole length (#855); the footprint ends where the roof's
  // underside passes the buried depth (the roof is one plane over a step, so the line between is straight)
  const unburied = (poly: Vec2[]): Vec2[] => {
    if (!roofUnder) return poly;
    const depth = poly.map(([x, z]) => {
      const r = roofUnder(x, z);
      return r === null ? Infinity : r - BURIED;
    });
    if (depth.every((d) => d >= 0)) return poly;
    if (depth.every((d) => d < 0)) return [];
    const out: Vec2[] = [];
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      const [p, q] = [poly[i], poly[j]];
      const [dp, dq] = [depth[i], depth[j]];
      if (dp >= 0) out.push(p);
      if (dp >= 0 !== dq >= 0 && Number.isFinite(dp) && Number.isFinite(dq)) {
        const k = dp / (dp - dq);
        out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
      }
    }
    return out;
  };
  // the lowest wall top along a stretch of a wall (sampled), for openings and the top edge line
  const lowestTop = (a: Vec2, ax: Vec2, s0: number, s1: number, H: number, wall?: Wall): number => {
    if (!roofUnder && !wall?.slope) return H;
    // the samples decide: under a dormer they may lie above the wall's own height (#1156)
    let lo = Infinity;
    const n = Math.max(2, Math.ceil((s1 - s0) / 0.25) + 1);
    for (let i = 0; i < n; i++) {
      const s = s0 + ((s1 - s0) * i) / (n - 1);
      lo = Math.min(lo, topAt(a[0] + ax[0] * s, a[1] + ax[1] * s, H, wall));
    }
    return lo;
  };

  // ---------------------------------------------------------------- floors (with stair holes)
  const floorBuf = new GeoBuffer(true, true);
  const roomTris: FloorGeometry["roomTris"] = [];
  const holeLines = new LineBuffer();
  const cutHoles: Vec2[][] = [];
  for (const room of floor.rooms) {
    if (room.points.length < 3) continue;
    const poly = ccw(room.points);
    const look = FLOOR_LOOK[room.floor_material] ?? FLOOR_LOOK.wood;
    const top = new Color(look.color);
    const inside = roomHoles(poly, holes);
    cutHoles.push(...inside);
    const all = [...poly, ...inside.flat()];
    const start = floorBuf.count;
    for (const [i, j, l] of triangulate(poly, inside)) {
      const a = all[i];
      const b = all[j];
      const c = all[l];
      floorBuf.tri([a[0], 0, a[1]], [c[0], 0, c[1]], [b[0], 0, b[1]], top, top, top, [a[0], a[1], c[0], c[1], b[0], b[1]], ALWAYS, look.tile);
    }
    roomTris.push({ roomId: room.id, start, end: floorBuf.count, color: look.color });
    const slab = new Color(NEON.slab);
    const sides = (ring: Vec2[]) => {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        floorBuf.tri([a[0], -SLAB, a[1]], [a[0], 0, a[1]], [b[0], 0, b[1]], slab);
        floorBuf.tri([a[0], -SLAB, a[1]], [b[0], 0, b[1]], [b[0], -SLAB, b[1]], slab);
      }
    };
    sides(poly);
    for (const h of inside) {
      // the hole's inner faces look into the hole
      sides([...ccw(h)].reverse());
      for (let i = 0; i < h.length; i++) {
        const a = h[i];
        const b = h[(i + 1) % h.length];
        // a bright rim like the walls' tops, so the opening reads from above
        holeLines.seg([a[0], 0.006, a[1]], [b[0], 0.006, b[1]], EDGE_TOP);
        holeLines.seg([a[0], -SLAB, a[1]], [b[0], -SLAB, b[1]], EDGE_SOFT);
      }
    }
  }

  // ---------------------------------------------------------------- buckets and openings
  const bucketIndex = new Map<string, number>();
  const buckets: (Vec2 | null)[] = [];
  const wallBucket = new Map<Wall, number>();
  // free walls drawn as outer walls (rooms on one side only): their room side, so they turn to glass and carry
  // blinds outside like the room's own outer walls (#542)
  const freeOuter = new Map<Wall, boolean>();
  for (const wall of walls) {
    if (!wall.free) continue;
    const left = freeWallRoomLeft(wall, floor.rooms);
    if (left !== null) freeOuter.set(wall, left);
  }
  // outer walls are grouped by the direction they really face, so each turns to glass at its own angle (#1189); a wall
  // between one's own room and decoration is an outer wall of that room (the decoration is gone while it is open)
  const toDecor = (w: Wall) => !w.free && w.roomLeft !== null && w.roomRight !== null && decorRooms.has(w.roomLeft) !== decorRooms.has(w.roomRight);
  const outer = walls.flatMap((wall) => {
    const freeLeft = freeOuter.get(wall);
    if (!wall.exterior && freeLeft === undefined && !toDecor(wall)) return [];
    const dx = wall.b[0] - wall.a[0];
    const dz = wall.b[1] - wall.a[1];
    const l = Math.hypot(dx, dz) || 1;
    const k = freeLeft === false || (toDecor(wall) && decorRooms.has(wall.roomLeft!)) ? -1 : 1;
    return [{ wall, out: [(k * dz) / l, (-k * dx) / l] as Vec2, len: l }]; // right normal: away from the room
  });
  const faces = facingGroups(outer, MAX_BUCKETS - 1);
  const groupOf = new Map(outer.map((o, i) => [o.wall, faces.of[i]]));
  for (const wall of walls) {
    const g = groupOf.get(wall);
    const key = g === undefined ? "interior" : `g${g}`;
    const normal: Vec2 | null = g === undefined ? null : faces.normals[g];
    let b = bucketIndex.get(key);
    if (b === undefined) {
      b = buckets.length;
      bucketIndex.set(key, b);
      buckets.push(normal);
    }
    wallBucket.set(wall, b);
  }

  const spans = new Map<Wall, Span[]>();
  const openings: OpeningInfo[] = [];
  for (const o of floor.openings) {
    const host = openingHost(o, floor.rooms, floor.walls ?? []);
    if (!host) continue;
    const hit = locateOpening(walls, o, host);
    if (!hit) continue;
    const { wall, s } = hit;
    const ax: Vec2 = unit([wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]]);
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    // across a transition without a wall the opening may reach into the wall carrying on in line (#624)
    const prev = s - o.width / 2 < -1e-6 ? wallContinuation(walls, wall, false) : null;
    const next = s + o.width / 2 > len + 1e-6 ? wallContinuation(walls, wall, true) : null;
    const lenOf = (w: Wall | null) => (w ? Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) : 0);
    const lo = -lenOf(prev);
    const hi = len + lenOf(next);
    const width = Math.min(o.width, hi - lo);
    const s0 = Math.max(lo, Math.min(hi - width, s - width / 2));
    // in a free wall the "room" side is the side with the rooms, else the left of the wall as drawn; an outer wall has its room on the left, whatever
    // room the opening was given (a window filed under the neighbouring room had its blind inside, #542)
    const hp = host.room.points;
    const freeLeft = freeOuter.get(wall);
    const roomLeft = wall.free
      ? (freeLeft ?? ax[0] * (hp[1][0] - hp[0][0]) + ax[1] * (hp[1][1] - hp[0][1]) > 0)
      : wall.exterior || wall.roomLeft === o.room_id;
    const nLeft: Vec2 = [-ax[1], ax[0]];
    const toRoom: Vec2 = roomLeft ? nLeft : [-nLeft[0], -nLeft[1]];
    const top = Math.min(lowestTop(wall.a, ax, s0, s0 + width, wallHeight(wall, floor.height), wall) - 0.02, o.sill + o.height);
    const sill = Math.max(0, Math.min(o.sill, top - 0.1));
    // looking at the wall from the room, "right" is (toRoom.z, -toRoom.x)
    const right: Vec2 = [toRoom[1], -toRoom[0]];
    const startIsLeft = ax[0] * right[0] + ax[1] * right[1] > 0;
    const info: OpeningInfo = {
      opening: o,
      bucket: wallBucket.get(wall)!,
      start: [wall.a[0] + ax[0] * s0, wall.a[1] + ax[1] * s0],
      axis: ax,
      width,
      toRoom,
      faceRoom: roomLeft ? wall.left : wall.right,
      faceOut: roomLeft ? wall.right : wall.left,
      sill,
      top,
      hingeAtStart: (o.hinge === "left") === startIsLeft,
      exterior: wall.exterior || freeLeft !== undefined,
      ...(decorWall(wall) ? { decor: true } : {}),
    };
    openings.push(info);
    let list = spans.get(wall);
    if (!list) spans.set(wall, (list = []));
    list.push({ s0, s1: s0 + width, sill, top, info });
    for (const w of [prev, next]) {
      if (!w) continue;
      // the same stretch in the next wall's own measure
      const t = (k: number) => (wall.a[0] + ax[0] * k - w.a[0]) * ax[0] + (wall.a[1] + ax[1] * k - w.a[1]) * ax[1];
      const c0 = Math.max(0, t(s0));
      const c1 = Math.min(lenOf(w), t(s0 + width));
      if (c1 - c0 < 1e-4) continue;
      let more = spans.get(w);
      if (!more) spans.set(w, (more = []));
      more.push({ s0: c0, s1: c1, sill, top, info, cont: true });
    }
  }

  // ---------------------------------------------------------------- wall solids
  const cut = Math.min(floor.cut_height, floor.height);
  const wallBuf = new GeoBuffer();
  const floorSide = wallColors(floor);
  for (const wall of walls) {
    const f0 = wallBuf.f.length;
    const b = wallBucket.get(wall)!;
    const ax = unit([wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]]);
    const list = (spans.get(wall) ?? []).sort((p, q) => p.s0 - q.s0);
    // a wall drawn on its own may have a colour of its own, on both sides (#1101)
    const own = wall.free && floorSide ? hexColor(floor.walls?.find((w) => w.id === wall.free)?.color) : null;
    const sideColor = own !== null ? () => own : floorSide;
    const H = wallHeight(wall, floor.height);
    // under a dormer it may rise above its own height (#1156)
    const reach = reachOf(wall, H);
    // pieces along the axis, cut at every opening edge: each piece leaves out all the openings above it
    // (two windows one above the other, a window over a door), the wall fills what remains
    const pieces: { t0: number; t1: number; ranges: [number, number][] }[] = [];
    const stops = [-Infinity, ...new Set(list.flatMap((sp) => [sp.s0, sp.s1])).values(), Infinity].sort((a, b) => a - b);
    for (let i = 0; i + 1 < stops.length; i++) {
      const t0 = stops[i];
      const t1 = stops[i + 1];
      if (t1 - t0 < 1e-6) continue;
      const mid = Number.isFinite(t0) && Number.isFinite(t1) ? (t0 + t1) / 2 : Number.isFinite(t0) ? t0 + 1 : t1 - 1;
      const covering = list.filter((sp) => sp.s0 < mid && sp.s1 > mid).map((sp) => [sp.sill, sp.top] as [number, number]).sort((a, b) => a[0] - b[0]);
      const ranges: [number, number][] = [];
      let y = -SLAB;
      for (const [a, b] of covering) {
        // the slab under a doorway ends just below the floor: a top at floor level fights with the room
        // floors over the gap and flickers as a strip in every passage (#290)
        if (a > y + 1e-4) ranges.push([y, a < 1e-4 ? -DOORWAY_DROP : a]);
        y = Math.max(y, b);
      }
      if (reach > y + 1e-4) ranges.push([y, reach]);
      pieces.push({ t0, t1, ranges });
    }
    // under a roof the pieces are cut into short steps, so each step's top lies in one roof plane
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    // under a roof or with a sloping top of its own (D569)
    const underRoof = (roofUnder || wall.slope) && (lowestTop(wall.a, ax, 0, len, H, wall) < H - 1e-3 || reach > H + 1e-3);
    const steps = underRoof
      ? pieces.flatMap((piece) => {
          const t0 = Math.max(piece.t0, -0.5);
          const t1 = Math.min(piece.t1, len + 0.5);
          const n = Math.max(1, Math.ceil((t1 - t0) / 0.3));
          return Array.from({ length: n }, (_, i) => ({ t0: i === 0 ? piece.t0 : t0 + ((t1 - t0) * i) / n, t1: i === n - 1 ? piece.t1 : t0 + ((t1 - t0) * (i + 1)) / n, ranges: piece.ranges, inner0: i > 0, inner1: i < n - 1 }));
        })
      : pieces.map((piece) => ({ ...piece, inner0: false, inner1: false }));
    const tOf = (p: Vec2) => (p[0] - wall.a[0]) * ax[0] + (p[1] - wall.a[1]) * ax[1];
    // a step partly over a roof below the floor is cut finer, and the buried bits are left out (#638)
    const fine = (piece: (typeof steps)[number]): (typeof steps)[number][] => {
      if (!roofUnder) return [piece];
      const poly = clipAlong(wall.footprint, wall.a, ax, piece.t0, piece.t1);
      const hits = poly.filter(([x, z]) => buried(x, z)).length;
      if (hits === 0) return [piece];
      if (hits === poly.length) return [];
      const t0 = Math.max(piece.t0, -0.5);
      const t1 = Math.min(piece.t1, len + 0.5);
      const n = Math.max(1, Math.ceil((t1 - t0) / 0.05));
      return Array.from({ length: n }, (_, i) => ({
        t0: i === 0 ? piece.t0 : t0 + ((t1 - t0) * i) / n,
        t1: i === n - 1 ? piece.t1 : t0 + ((t1 - t0) * (i + 1)) / n,
        ranges: piece.ranges,
        inner0: i > 0 || piece.inner0,
        inner1: i < n - 1 || piece.inner1,
      })).filter((st) => !clipAlong(wall.footprint, wall.a, ax, st.t0, st.t1).every(([x, z]) => buried(x, z)));
    };
    // a step whose top crosses the cut height is split where it does: built whole, the part above the cut was
    // left out and the part below ended on a straight line from its low corner to the cut – a notch in the
    // slope (#821)
    const crossing = (piece: (typeof steps)[number]): (typeof steps)[number][] => {
      const topOn = (t: number) => topAt(wall.a[0] + ax[0] * t, wall.a[1] + ax[1] * t, H, wall);
      let lo = Math.max(piece.t0, 0);
      let hi = Math.min(piece.t1, len);
      if (hi - lo < 0.01 || (topOn(lo) - cut) * (topOn(hi) - cut) >= 0) return [piece];
      const rising = topOn(hi) > cut;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (topOn(mid) > cut === rising) hi = mid;
        else lo = mid;
      }
      // the split lies on the high side, so the upper step's lowest top is never below the cut
      const t = rising ? hi : lo;
      return [
        { ...piece, t1: t, inner1: true },
        { ...piece, t0: t, inner0: true },
      ];
    };
    // a step across a jump of the roof (the edge of a dormer's opening) is split where it jumps: built whole, its top
    // slanted across the step from the low roof to the high one (#1145); the lower side's face at the step lies inside
    // the taller one's and is left out
    const jumps = (piece: (typeof steps)[number]): (typeof steps)[number][] => {
      const topOn = (t: number) => topAt(wall.a[0] + ax[0] * t, wall.a[1] + ax[1] * t, H, wall);
      const j = roofUnder ? topJump(topOn, Math.max(piece.t0, 0), Math.min(piece.t1, len)) : null;
      if (!j) return [piece];
      const lowFirst = topOn(j[0]) < topOn(j[1]);
      return [
        { ...piece, t1: j[0], inner1: lowFirst },
        { ...piece, t0: j[1], inner0: !lowFirst },
      ];
    };
    const kept = (underRoof ? steps.flatMap(fine).flatMap(jumps).flatMap(crossing) : steps).flatMap((piece) => {
      const poly = underRoof ? unburied(clipAlong(wall.footprint, wall.a, ax, piece.t0, piece.t1)) : clipAlong(wall.footprint, wall.a, ax, piece.t0, piece.t1);
      // an opening starting right at the wall's end leaves a piece of no area there: drawn, it stood as a thin
      // plate in the passage (#1158) – and it is no neighbour that would hide the lintel's end face
      return poly.length < 3 || Math.abs(polygonArea(poly)) < 1e-6 ? [] : [{ piece, poly }];
    });
    // the heights where a piece has no wall (ranges run upwards): only there is its neighbour's end face seen
    const gaps = (ranges: [number, number][]): [number, number][] => {
      const out: [number, number][] = [];
      let y = -Infinity;
      for (const [a, c] of ranges) {
        if (a > y + 1e-6) out.push([y, a]);
        y = Math.max(y, c);
      }
      out.push([y, Infinity]);
      return out;
    };
    for (let i = 0; i < kept.length; i++) {
      const { piece, poly } = kept[i];
      // the faces between two steps of one piece are inside the wall: left out, or they show as stripes
      // through the see-through walls (D180)
      const on = (p: Vec2, t: number) => Math.abs(tOf(p) - t) < 1e-4;
      const skipSide = (p: Vec2, q: Vec2) => (piece.inner0 && on(p, piece.t0) && on(q, piece.t0)) || (piece.inner1 && on(p, piece.t1) && on(q, piece.t1));
      // at an opening's edge the pieces on both sides stand against each other (steps of one piece share its ranges):
      // the end faces are drawn only where the other piece has no wall – the reveal between sill and lintel; drawn
      // whole, they stood as strips from the floor to the top inside the see-through walls (#1182)
      const prev = i > 0 ? kept[i - 1].piece : null;
      const next = i + 1 < kept.length ? kept[i + 1].piece : null;
      const open0 = prev && prev.ranges !== piece.ranges && Math.abs(prev.t1 - piece.t0) < 1e-6 ? gaps(prev.ranges) : null;
      const open1 = next && next.ranges !== piece.ranges && Math.abs(next.t0 - piece.t1) < 1e-6 ? gaps(next.ranges) : null;
      const sideBands = open0 || open1 ? (p: Vec2, q: Vec2) => (open0 && on(p, piece.t0) && on(q, piece.t0) ? open0 : open1 && on(p, piece.t1) && on(q, piece.t1) ? open1 : null) : undefined;
      // the roof over this step: the lowest point of its footprint decides what is left of each range
      const roofTop = underRoof ? Math.min(...poly.map(([x, z]) => topAt(x, z, H, wall))) : H;
      for (const [y0, y1raw] of piece.ranges) {
        const y1 = Math.min(y1raw, underRoof ? Math.max(...poly.map(([x, z]) => topAt(x, z, H, wall))) : y1raw);
        if (y1 - y0 < 1e-4 || roofTop - y0 < 0.01) continue;
        const lintel = y0 > 0.01;
        const sloped = underRoof && y1raw > roofTop;
        const topOf = (x: number, z: number) => Math.min(y1raw, topAt(x, z, H, wall));
        if (y0 < cut - 1e-6) {
          // the top face at the cut height is only seen while the wall is cut
          const topFold = y1 > cut + 1e-6 ? CAP_OFFSET + b : LOWER_OFFSET + b;
          const capped = sloped && roofTop < cut ? (x: number, z: number) => Math.min(cut, topOf(x, z)) : Math.min(y1, cut);
          pushPrism(wallBuf, poly, y0, capped, NEON.wall, NEON.wallTop, { sideColor, aoFrom: 0, bottom: lintel, fold: LOWER_OFFSET + b, topFold, skipSide, sideBands });
        }
        if (y1 > cut + 1e-6 && roofTop > cut - 1e-6) pushPrism(wallBuf, poly, Math.max(y0, cut), sloped ? topOf : y1, NEON.wall, NEON.wallTop, { sideColor, aoFrom: 0, fold: b, bottom: lintel && y0 >= cut, skipSide, sideBands });
      }
    }
    if (decorWall(wall)) wallBuf.f.fill(DECOR_OFFSET, f0);
  }

  // ---------------------------------------------------------------- edges
  const points = walls.flatMap((w) => w.footprint);
  const outline = outlineOf(walls, points);
  const lines = new LineBuffer();
  lines.p.push(...holeLines.p);
  lines.c.push(...holeLines.c);
  lines.f.push(...holeLines.f);
  const spansOf = (w: Wall, keep: (sp: Span) => boolean) => (spans.get(w) ?? []).filter(keep);
  // a wall end an opening reaches stands open below the opening's top: its end face draws no base, cut or corner
  // lines there (#1158)
  const openEnds = new Map<string, Span>();
  for (const e of outline.edges) {
    const sp = openEndSpan(e, spans.get(e.wall) ?? []);
    if (sp) for (const p of [e.a, e.b]) openEnds.set(vkey(p), sp);
  }
  const openAt = (p: Vec2) => openEnds.has(vkey(p));
  const edges = decorLast(outline.edges, (e) => decorWall(e.wall));
  let mark = -1;
  for (const [i, e] of edges.list.entries()) {
    if (i === edges.from) mark = lines.f.length;
    const b = wallBucket.get(e.wall)!;
    const open = openEndSpan(e, spans.get(e.wall) ?? []);
    if (open) {
      if (open.sill > 0.005) lines.seg([e.a[0], 0.004, e.a[1]], [e.b[0], 0.004, e.b[1]], EDGE_BASE);
      if (!(open.sill < cut && open.top > cut)) lines.seg([e.a[0], cut, e.a[1]], [e.b[0], cut, e.b[1]], EDGE_CUT, CUT_OFFSET + b);
      const H = wallHeight(e.wall, floor.height);
      if (open.top < H - 0.021) {
        const ya = topAt(e.a[0], e.a[1], H, e.wall);
        const yb = topAt(e.b[0], e.b[1], H, e.wall);
        lines.seg([e.a[0], ya, e.a[1]], [e.b[0], yb, e.b[1]], EDGE_TOP, Math.max(ya, yb) <= cut + 1e-6 ? LOWER_OFFSET + b : b);
      }
      continue;
    }
    // base line along the floor: not across doorways
    for (const [p, q] of subtractSpans(e, spansOf(e.wall, (sp) => sp.sill <= 0.005))) lines.seg([p[0], 0.004, p[1]], [q[0], 0.004, q[1]], EDGE_BASE);
    // cut line: not where an opening crosses the cut height
    for (const [p, q] of subtractSpans(e, spansOf(e.wall, (sp) => sp.sill < cut && sp.top > cut))) lines.seg([p[0], cut, p[1]], [q[0], cut, q[1]], EDGE_CUT, CUT_OFFSET + b);
    // top line: not where an opening reaches the top; a wall below the cut height keeps its top line;
    // under a roof it follows the slope in short steps
    const H = wallHeight(e.wall, floor.height);
    // an opening reaches the top unless the wall rises above it under a dormer (#1156)
    const eAx = unit([e.wall.b[0] - e.wall.a[0], e.wall.b[1] - e.wall.a[1]]);
    const reachesTop = (sp: Span) => {
      if (sp.top < H - 0.021) return false;
      const m = (sp.s0 + sp.s1) / 2;
      return !roofRise || topAt(e.wall.a[0] + eAx[0] * m, e.wall.a[1] + eAx[1] * m, H, e.wall) <= sp.top + 0.021;
    };
    for (const [p, q] of subtractSpans(e, spansOf(e.wall, reachesTop))) {
      if (!roofUnder && !e.wall.slope) {
        lines.seg([p[0], H, p[1]], [q[0], H, q[1]], EDGE_TOP, H <= cut + 1e-6 ? LOWER_OFFSET + b : b);
        continue;
      }
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.3));
      for (let i = 0; i < n; i++) {
        const a: Vec2 = [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n];
        const c: Vec2 = [p[0] + ((q[0] - p[0]) * (i + 1)) / n, p[1] + ((q[1] - p[1]) * (i + 1)) / n];
        if (buried(a[0], a[1]) && buried(c[0], c[1])) continue;
        const ya = topAt(a[0], a[1], H, e.wall);
        const yc = topAt(c[0], c[1], H, e.wall);
        const fold = (y0: number, y1: number) => (Math.max(y0, y1) <= cut + 1e-6 ? LOWER_OFFSET + b : b);
        // where the roof jumps (the edge of a dormer's opening) the line steps straight up or down (#1145)
        const pt = (k: number): Vec2 => [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k];
        const top = (k: number) => topAt(pt(k)[0], pt(k)[1], H, e.wall);
        const j = topJump(top, 0, 1, 0.01, Math.hypot(c[0] - a[0], c[1] - a[1]));
        if (!j) {
          lines.seg([a[0], ya, a[1]], [c[0], yc, c[1]], EDGE_TOP, fold(ya, yc));
          continue;
        }
        const [p0, p1] = [pt(j[0]), pt(j[1])];
        const [y0, y1] = [top(j[0]), top(j[1])];
        lines.seg([a[0], ya, a[1]], [p0[0], y0, p0[1]], EDGE_TOP, fold(ya, y0));
        lines.seg([p0[0], y0, p0[1]], [p1[0], y1, p1[1]], EDGE_TOP, fold(y0, y1));
        lines.seg([p1[0], y1, p1[1]], [c[0], yc, c[1]], EDGE_TOP, fold(y1, yc));
      }
    }
  }
  if (mark >= 0) decorLines(lines, mark);
  const topOfWall = (w: Wall, p: Vec2) => topAt(p[0], p[1], wallHeight(w, floor.height), w);
  const corners = decorLast(outline.corners, (c) => c.walls.every(decorWall));
  mark = -1;
  for (const [i, c] of corners.list.entries()) {
    if (i === corners.from) mark = lines.f.length;
    if (buried(c.p[0], c.p[1])) continue;
    // the corner line reaches up to the tallest wall meeting there, not to whichever came first (#417)
    const tall = c.walls.reduce((m, w) => (topOfWall(w, c.p) > topOfWall(m, c.p) + 1e-6 ? w : m), c.wall);
    const H = topAt(c.p[0], c.p[1], wallHeight(tall, floor.height), tall);
    const open = c.walls.length === 1 ? openEnds.get(vkey(c.p)) : undefined;
    if (open) {
      // an open wall end: the corner stands only below the sill and above the opening
      if (open.sill > 0.01) lines.segSplit([c.p[0], 0.004, c.p[1]], [c.p[0], open.sill, c.p[1]], EDGE_SOFT, cut, wallBucket.get(tall)!);
      if (H > open.top + 0.01) lines.segSplit([c.p[0], open.top, c.p[1]], [c.p[0], H, c.p[1]], EDGE_SOFT, Math.min(cut, H), wallBucket.get(tall)!);
      continue;
    }
    lines.segSplit([c.p[0], 0.004, c.p[1]], [c.p[0], H, c.p[1]], EDGE_SOFT, Math.min(cut, H), wallBucket.get(tall)!);
  }
  if (mark >= 0) decorLines(lines, mark);
  // a joint between walls of different heights: the taller wall's end stands free above the lower one, so
  // its top edge runs across the joint and its edges come down to the lower wall's top (#417)
  const joints = decorLast(outline.joints, (j) => j.walls.every(decorWall));
  mark = -1;
  for (const [i, j] of joints.list.entries()) {
    if (i === joints.from) mark = lines.f.length;
    const [lo, hi] = j.walls;
    const ya = [topOfWall(lo, j.a), topOfWall(hi, j.a)];
    const yb = [topOfWall(lo, j.b), topOfWall(hi, j.b)];
    if (Math.abs(ya[0] - ya[1]) < 0.01 && Math.abs(yb[0] - yb[1]) < 0.01) continue;
    const tall = ya[1] + yb[1] >= ya[0] + yb[0] ? hi : lo;
    const b = wallBucket.get(tall)!;
    const ha = Math.max(...ya);
    const hb = Math.max(...yb);
    lines.seg([j.a[0], ha, j.a[1]], [j.b[0], hb, j.b[1]], EDGE_TOP, Math.max(ha, hb) <= cut + 1e-6 ? LOWER_OFFSET + b : b);
    for (const [p, y] of [[j.a, ya], [j.b, yb]] as const) {
      const low = Math.min(...y);
      const high = Math.max(...y);
      if (high - low > 0.01) lines.segSplit([p[0], low, p[1]], [p[0], high, p[1]], EDGE_SOFT, cut, b);
    }
  }
  if (mark >= 0) decorLines(lines, mark);
  const spanLists = decorLast([...spans], ([w]) => decorWall(w));
  mark = -1;
  for (const [i, [, list]] of spanLists.list.entries()) {
    if (i === spanLists.from) mark = lines.f.length;
    for (const sp of list) if (!sp.cont) pushOpeningLines(lines, sp, cut, openAt);
  }
  if (mark >= 0) decorLines(lines, mark);

  // ---------------------------------------------------------------- furniture and shadows
  const shadow = buildShadow(outline.edges, floor.rooms, spans);
  const waterBuf = new GeoBuffer();
  pushOutdoor(wallBuf, lines, floor, waterBuf, floorBuf);
  if (surroundings) pushSurroundings(wallBuf, lines, surroundings, groundLevel(floor) + surroundings.y);
  for (const s of solar) pushModules(wallBuf, lines, s.face, s.field, floor.elevation);

  // lamps are drawn live by the viewer (they glow with their light)
  const furnitureTris: FloorGeometry["furnitureTris"] = [];
  for (const item of floor.furniture) {
    if (isLamp(item.type)) continue;
    const start = wallBuf.count;
    const l0 = lines.p.length / 6;
    let f = item;
    let base = mountBase(floor, f);
    if (GANG_TYPES.has(f.type)) {
      // a switch or socket dropped into a wall stands on its face, on a low wall below its top (#593)
      const at = placeWallPlate(walls, f, floor.height, base);
      f = { ...f, x: at.x, z: at.z };
      base = at.y;
    }
    pushFurniture(wallBuf, lines, shadow, f, base);
    // a wardrobe or a stair reaching above the cut height is cut with the walls, so it hides nothing behind it
    if (base + f.h > cut + 0.05) {
      cutAbove(wallBuf, start, cut, FURN_OFFSET);
      cutLinesAbove(lines, l0, cut, FURN_OFFSET);
    }
    if (decorRooms.size && inDecor(f.x, f.z)) {
      wallBuf.f.fill(DECOR_OFFSET, start * 3);
      decorLines(lines, l0 * 2);
    }
    furnitureTris.push({ id: f.id, start, end: wallBuf.count });
  }

  return {
    floor: floorBuf.geometry(),
    roomTris,
    holes: cutHoles,
    walls: wallBuf.geometry(),
    water: waterBuf.geometry(),
    lines: lines.geometry(),
    shadow: shadow.geometry(),
    buckets,
    openings,
    walls2d: walls,
    wallDecor: walls.map(decorWall),
    openRooms,
    wallBuckets: walls.map((w) => wallBucket.get(w)!),
    furnitureTris,
    roofUnder,
  };
}

/** Jambs, sill and lintel edges of an opening on both wall faces, split at the cut height. */
function pushOpeningLines(lines: LineBuffer, sp: Span, cut: number, openAt: (p: Vec2) => boolean): void {
  const { info } = sp;
  const b = info.bucket;
  const at = (s: number, n: number, y: number) => [
    info.start[0] + info.axis[0] * (s - sp.s0) + info.toRoom[0] * n,
    y,
    info.start[1] + info.axis[1] * (s - sp.s0) + info.toRoom[1] * n,
  ];
  const foldAt = (y: number) => (y > cut + 1e-6 ? b : ALWAYS);
  const bottom = Math.max(sp.sill, 0.004);
  // a jamb at an open wall end has no wall beside it: no jamb line there (#1158)
  const open = (s: number, n: number) => {
    const p = at(s, n, 0);
    return openAt([p[0], p[2]]);
  };
  for (const n of [info.faceRoom, -info.faceOut]) {
    for (const s of [sp.s0, sp.s1]) if (!open(s, n)) lines.segSplit(at(s, n, bottom), at(s, n, sp.top), EDGE_SOFT, cut, b);
    lines.seg(at(sp.s0, n, sp.top), at(sp.s1, n, sp.top), EDGE_SOFT, foldAt(sp.top));
    if (sp.sill > 0.01) lines.seg(at(sp.s0, n, sp.sill), at(sp.s1, n, sp.sill), EDGE_SOFT, foldAt(sp.sill));
  }
  // edges across the wall thickness (reveals), and the cut section of the jambs
  for (const s of [sp.s0, sp.s1]) {
    lines.seg(at(s, info.faceRoom, sp.top), at(s, -info.faceOut, sp.top), EDGE_SOFT, foldAt(sp.top));
    if (sp.sill > 0.01) lines.seg(at(s, info.faceRoom, sp.sill), at(s, -info.faceOut, sp.sill), EDGE_SOFT, foldAt(sp.sill));
    if (sp.sill < cut && sp.top > cut && !open(s, info.faceRoom) && !open(s, -info.faceOut)) lines.seg(at(s, info.faceRoom, cut), at(s, -info.faceOut, cut), EDGE_CUT, CUT_OFFSET + b);
  }
}

/** Part of a polygon between two lines perpendicular to `axis` (t measured from `origin`). */
export function clipAlong(poly: Vec2[], origin: Vec2, axis: Vec2, t0: number, t1: number): Vec2[] {
  const t = (p: Vec2) => (p[0] - origin[0]) * axis[0] + (p[1] - origin[1]) * axis[1];
  let out = poly;
  if (Number.isFinite(t0)) out = clipHalf(out, (p) => t(p) - t0);
  if (Number.isFinite(t1)) out = clipHalf(out, (p) => t1 - t(p));
  return out;
}

/** Sutherland–Hodgman against one half-plane (keeps d(p) >= 0). */
function clipHalf(poly: Vec2[], d: (p: Vec2) => number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = d(a);
    const db = d(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const k = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    }
  }
  return out;
}

interface OutlineEdge {
  a: Vec2;
  b: Vec2;
  wall: Wall;
}

interface Outline {
  /** Edges of the merged wall footprints (joints between walls left out), counter-clockwise per wall. */
  edges: OutlineEdge[];
  /** Vertices where the outline turns a corner, with a wall they belong to (and every wall meeting there). */
  corners: { p: Vec2; wall: Wall; walls: Wall[] }[];
  /** Edges two walls share (where they are joined), with both walls. */
  joints: { a: Vec2; b: Vec2; walls: [Wall, Wall] }[];
}

const r3 = (v: number) => Math.round(v * 1000);
const vkey = (p: Vec2) => `${r3(p[0])},${r3(p[1])}`;
const ekey = (a: Vec2, b: Vec2) => {
  const s = vkey(a);
  const t = vkey(b);
  return s < t ? `${s}|${t}` : `${t}|${s}`;
};

/** Edges of a polygon, split wherever one of `points` lies on them (so T-joints line up). */
function splitEdges(poly: Vec2[], points: Vec2[]): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-8) continue;
    const cuts: number[] = [];
    for (const p of points) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2;
      if (t <= 1e-6 || t >= 1 - 1e-6) continue;
      const off = Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / Math.sqrt(l2);
      if (off < 1e-4) cuts.push(t);
    }
    cuts.sort((p, q) => p - q);
    let prev = a;
    for (const t of cuts) {
      const q: Vec2 = [a[0] + dx * t, a[1] + dz * t];
      if (vkey(q) !== vkey(prev)) out.push([prev, q]);
      prev = q;
    }
    out.push([prev, b]);
  }
  return out;
}

/**
 * Outline of the walls' footprints: edges no other footprint shares, and the vertices where those
 * edges change direction. Edges are split at `points` first, so an edge partly covered by another
 * wall (T-joint) keeps only its free part.
 */
export function outlineOf(walls: Wall[], points: Vec2[]): Outline {
  const pieces = walls.map((w) => ({ wall: w, edges: splitEdges(w.footprint, points) }));
  const count = new Map<string, number>();
  const owners = new Map<string, { a: Vec2; b: Vec2; walls: Wall[] }>();
  for (const { wall, edges } of pieces) {
    for (const [a, b] of edges) {
      const k = ekey(a, b);
      count.set(k, (count.get(k) ?? 0) + 1);
      const o = owners.get(k);
      if (o) o.walls.push(wall);
      else owners.set(k, { a, b, walls: [wall] });
    }
  }
  const joints: Outline["joints"] = [];
  for (const o of owners.values()) if (o.walls.length === 2 && o.walls[0] !== o.walls[1]) joints.push({ a: o.a, b: o.b, walls: [o.walls[0], o.walls[1]] });
  const edges: OutlineEdge[] = [];
  const dirs = new Map<string, { p: Vec2; wall: Wall; walls: Wall[]; d: Vec2[] }>();
  const addDir = (p: Vec2, wall: Wall, d: Vec2) => {
    const k = vkey(p);
    let e = dirs.get(k);
    if (!e) dirs.set(k, (e = { p, wall, walls: [], d: [] }));
    e.d.push(d);
    if (!e.walls.includes(wall)) e.walls.push(wall);
  };
  for (const { wall, edges: list } of pieces) {
    for (const [a, b] of list) {
      if (count.get(ekey(a, b)) !== 1) continue;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1e-4) continue;
      edges.push({ a, b, wall });
      const d: Vec2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      addDir(a, wall, d);
      addDir(b, wall, d);
    }
  }
  const corners: Outline["corners"] = [];
  for (const { p, wall, walls: at, d } of dirs.values()) {
    // a vertex where the outline just continues straight (e.g. a T-joint seen from outside) is no corner
    if (d.some((u) => d.some((v) => Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.05))) corners.push({ p, wall, walls: at });
  }
  return { edges, corners, joints };
}

/** Parts of an outline edge outside the given opening spans (only for edges along the wall axis). */
function subtractSpans(e: OutlineEdge, list: Span[]): [Vec2, Vec2][] {
  if (!list.length) return [[e.a, e.b]];
  const ax = unit([e.wall.b[0] - e.wall.a[0], e.wall.b[1] - e.wall.a[1]]);
  const ex = unit([e.b[0] - e.a[0], e.b[1] - e.a[1]]);
  if (Math.abs(ax[0] * ex[0] + ax[1] * ex[1]) < 0.99) return [[e.a, e.b]];
  const t = (p: Vec2) => (p[0] - e.wall.a[0]) * ax[0] + (p[1] - e.wall.a[1]) * ax[1];
  const ta = t(e.a);
  const tb = t(e.b);
  const lo = Math.min(ta, tb);
  const hi = Math.max(ta, tb);
  let parts: [number, number][] = [[lo, hi]];
  for (const sp of list) {
    parts = parts.flatMap(([p, q]): [number, number][] => {
      if (sp.s1 <= p || sp.s0 >= q) return [[p, q]];
      const out: [number, number][] = [];
      if (sp.s0 > p) out.push([p, sp.s0]);
      if (sp.s1 < q) out.push([sp.s1, q]);
      return out;
    });
  }
  const at = (tt: number): Vec2 => {
    const k = (tt - ta) / (tb - ta || 1);
    return [e.a[0] + (e.b[0] - e.a[0]) * k, e.a[1] + (e.b[1] - e.a[1]) * k];
  };
  // keep the edge's direction: its normal tells which side the room is on
  return parts.filter(([p, q]) => q - p > 1e-4).map(([p, q]) => (ta <= tb ? [at(p), at(q)] : [at(q), at(p)]));
}

/** The opening that reaches a free wall end, when the outline edge is that end's face (across the wall). */
function openEndSpan(e: OutlineEdge, list: Span[]): Span | undefined {
  if (!list.length) return undefined;
  const ax = unit([e.wall.b[0] - e.wall.a[0], e.wall.b[1] - e.wall.a[1]]);
  const ex = unit([e.b[0] - e.a[0], e.b[1] - e.a[1]]);
  if (Math.abs(ax[0] * ex[0] + ax[1] * ex[1]) >= 0.99) return undefined;
  const t = (p: Vec2) => (p[0] - e.wall.a[0]) * ax[0] + (p[1] - e.wall.a[1]) * ax[1];
  const lo = Math.min(t(e.a), t(e.b));
  const hi = Math.max(t(e.a), t(e.b));
  return list.find((sp) => lo >= sp.s0 - 1e-4 && hi <= sp.s1 + 1e-4);
}

/** Strips on the floor along every wall face that borders a room (not across doorways). */
function buildShadow(edges: OutlineEdge[], rooms: readonly Room[], spans: Map<Wall, Span[]>): GeoBuffer {
  const buf = new GeoBuffer();
  const dark = new Color(SHADOW_DARK, SHADOW_DARK, SHADOW_DARK);
  const clear = new Color(1, 1, 1);
  const y = 0.002;
  for (const e of edges) {
    const doorways = (spans.get(e.wall) ?? []).filter((sp) => sp.sill <= 0.005);
    if (openEndSpan(e, doorways)) continue;
    for (const [a, b] of subtractSpans(e, doorways)) {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const l = Math.hypot(dx, dz);
      if (l < 0.05) continue;
      // footprints are counter-clockwise, so the right normal points away from the wall
      const n: Vec2 = [dz / l, -dx / l];
      const probe: Vec2 = [(a[0] + b[0]) / 2 + n[0] * 0.05, (a[1] + b[1]) / 2 + n[1] * 0.05];
      if (!rooms.some((r) => r.points.length >= 3 && pointInPolygon(probe, r.points))) continue;
      const a2: Vec2 = [a[0] + n[0] * SHADOW_WIDTH, a[1] + n[1] * SHADOW_WIDTH];
      const b2: Vec2 = [b[0] + n[0] * SHADOW_WIDTH, b[1] + n[1] * SHADOW_WIDTH];
      // the layer is drawn double-sided, so the winding does not matter
      buf.tri([a[0], y, a[1]], [a2[0], y, a2[1]], [b2[0], y, b2[1]], dark, clear, clear);
      buf.tri([a[0], y, a[1]], [b2[0], y, b2[1]], [b[0], y, b[1]], dark, clear, dark);
    }
  }
  return buf;
}

/** Ceiling openings of a floor: stairs on the floor directly below that reach up to it. */
export function stairHoles(floors: readonly Floor[], floor: Floor): Vec2[][] {
  return mergeHoles(stairHoleParts(floors, floor));
}

/** The openings of a floor one by one (each convex), for cutting them room by room before merging them. */
export function stairHoleParts(floors: readonly Floor[], floor: Floor): Vec2[][] {
  // a stairwell opening placed on this floor cuts its floor; stairs below that reach up here do too
  const own = floor.furniture.filter((f) => f.type === "stairwell").map(furnitureFootprint);
  const below = floors.filter((f) => f.elevation < floor.elevation).sort((p, q) => q.elevation - p.elevation)[0];
  if (!below) return own;
  const stairs = below.furniture
    .filter((f) => (STAIR_TYPES.has(f.type) || packItem(f.type)?.hole) && below.elevation + f.h >= floor.elevation - 0.3)
    .flatMap((f) => {
      if (f.type === "stairs_u") return uStairHole(f);
      const item = packItem(f.type);
      return item?.hole ? packStairHole(f, item) : [furnitureFootprint(f)];
    });
  // overlapping openings become one outline (an L-shaped stairwell made of two) – after cutting, room by room
  return [...own, ...stairs];
}

/**
 * The opening a U-stair needs (#742): its whole footprint on the side of the first flight and the landing, but on
 * the second flight's side only up to its top tread. With an even number of risers that flight is a tread shorter
 * than the first, and the floor above keeps the strip in front of it instead of a hole with nothing under it.
 */
export function uStairHole(f: Furniture): Vec2[][] {
  const { steps2, fw, landing, run } = stairsULayout(f.w, f.d, f.h);
  const zTop = -f.d / 2 + landing + run * steps2;
  if (zTop >= f.d / 2 - 1e-6) return [furnitureFootprint(f)];
  const a = (f.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const mx = f.mirror ? -1 : 1;
  const tf = (lx: number, lz: number): Vec2 => [f.x + mx * lx * c - lz * s, f.z + mx * lx * s + lz * c];
  const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => {
    const r = [tf(x0, z0), tf(x1, z0), tf(x1, z1), tf(x0, z1)];
    return f.mirror ? r.reverse() : r;
  };
  const xb0 = f.w / 2 - fw;
  return [rect(-f.w / 2, -f.d / 2, xb0, f.d / 2), rect(xb0, -f.d / 2, f.w / 2, zTop)];
}

/**
 * The opening a pack stair needs (#1073): where its parts stand – treads, landings, flights – instead of its whole box.
 * An L-stair leaves the corner beside its first flight empty, and the floor above keeps it there. Each part is grown
 * by a centimetre so neighbouring treads overlap and merge into one outline.
 */
export function packStairHole(f: Furniture, item: PackItem): Vec2[][] {
  const a = (f.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const mx = f.mirror ? -1 : 1;
  const tf = (lx: number, lz: number): Vec2 => [f.x + mx * lx * c - lz * s, f.z + mx * lx * s + lz * c];
  // an item that says what it cuts: its own outlines, stretched with it and placed like its parts
  if (item.holes?.length) return item.holes.map((h) => ccw(h.map(([x, z]) => tf((x * f.w) / item.size[0], (z * f.d) / item.size[1]))));
  const grow = 0.01;
  const out: Vec2[][] = [];
  for (const p of fitParts(item, f.w, f.d, f.h)) {
    // a loft's footprint takes in its top rectangle as well
    const tx = p.tx ?? p.x;
    const tz = p.tz ?? p.z;
    const tw = p.tw ?? p.w;
    const td = p.td ?? p.d;
    const x0 = Math.min(p.x - p.w / 2, tx - tw / 2) * f.w - grow;
    const x1 = Math.max(p.x + p.w / 2, tx + tw / 2) * f.w + grow;
    const z0 = Math.min(p.z - p.d / 2, tz - td / 2) * f.d - grow;
    const z1 = Math.max(p.z + p.d / 2, tz + td / 2) * f.d + grow;
    if (x1 - x0 < 0.03 || z1 - z0 < 0.03) continue;
    // a turned part turns around its own centre, as the model draws it
    const cx = p.x * f.w;
    const cz = p.z * f.d;
    const r = p.rot ? (p.rot * Math.PI) / 180 : 0;
    const rc = Math.cos(r);
    const rs = Math.sin(r);
    const turn = (x: number, z: number): Vec2 => (r ? tf(cx + (x - cx) * rc - (z - cz) * rs, cz + (x - cx) * rs + (z - cz) * rc) : tf(x, z));
    const ring = [turn(x0, z0), turn(x1, z0), turn(x1, z1), turn(x0, z1)];
    out.push(f.mirror ? ring.reverse() : ring);
  }
  return out.length ? out : [furnitureFootprint(f)];
}

/** How tall a wall stands: its own height (a low wall, a counter), never above the floor height. */
/**
 * Where a wall's top along its length jumps between `lo` and `hi` (the edge of a dormer's opening in the roof, #1145):
 * two points a hair apart with the jump between them, or null where the top runs on without a jump of at least `min`
 * (a ridge or a slope is none). `scale` is the length of the stretch in metres when `lo`…`hi` is not.
 */
export function topJump(top: (t: number) => number, lo: number, hi: number, min = 0.01, scale = hi - lo): [number, number] | null {
  if (hi - lo <= 0 || scale < 1e-3) return null;
  let a = top(lo);
  let c = top(hi);
  // a straight top (one roof plane) has its middle halfway between its ends; a jump puts it half the jump off
  if (Math.abs(top((lo + hi) / 2) - (a + c) / 2) < min / 4) return null;
  // halve towards the side that changes most, down to well under a millimetre
  const steps = Math.ceil(Math.log2(scale / 1e-6));
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    const m = top(mid);
    if (Math.abs(m - a) >= Math.abs(c - m)) {
      hi = mid;
      c = m;
    } else {
      lo = mid;
      a = m;
    }
  }
  return Math.abs(c - a) >= min ? [lo, hi] : null;
}

export function wallHeight(wall: Wall, floorHeight: number): number {
  // a sloping wall may rise above the floor height at its high end (a lean-to's tall side, D569)
  if (wall.slope) return Math.max(wall.slope.h0, wall.slope.h1);
  return Math.min(floorHeight, wall.height ?? floorHeight);
}

function unit(v: Vec2): Vec2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

/** A ring without points that repeat the one before (a clipped corner on the clipper's edge): the inset needs real edges. */
function dropRepeats(points: Vec2[]): Vec2[] {
  return points.filter((p, i) => {
    const q = points[(i + points.length - 1) % points.length];
    return points.length < 2 || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6;
  });
}

function ccw(points: Vec2[]): Vec2[] {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a >= 0 ? points : [...points].reverse();
}

/** How far a lid sits below its walls' top: the walls' tops stay in front of it. */
const LID_DROP = 0.01;

/**
 * A lid over rooms at the top of their walls, in the slab's colour: decoration (a floor the user does not live on) is
 * not to be looked into from above; where it reaches past the floor above, it reads as a flat roof.
 */
export function buildLid(rooms: Room[], height: number, holes: readonly Vec2[][] = []): BufferGeometry {
  const buf = new GeoBuffer();
  const color = new Color(NEON.slab);
  const y = height - LID_DROP;
  for (const room of rooms) {
    if (room.points.length < 3) continue;
    const poly = ccw(room.points);
    // open where the floor above is (stairs, a stairwell): a lid across them stood as a plate in the middle of the stair
    const inside = roomHoles(poly, holes);
    const all = [...poly, ...inside.flat()];
    for (const [i, j, l] of triangulate(poly, inside)) {
      const [a, b, c] = [all[i], all[j], all[l]];
      buf.tri([a[0], y, a[1]], [c[0], y, c[1]], [b[0], y, b[1]], color);
    }
  }
  return buf.geometry();
}

/**
 * The openings of a floor (stairs, a stairwell, one by one) cut out of a room's outline (counter-clockwise): the parts
 * inside it, merged, a few millimetres in.
 */
function roomHoles(poly: Vec2[], holes: readonly Vec2[][]): Vec2[][] {
  // an opening snapped to the room's edge is still cut, a few millimetres in from it
  // an opening across a room line is cut in every room it covers: here, the part inside this room (#353)
  // the openings are clipped one by one and only then merged: an opening joined with the stairs' own hole before
  // (overlapping, no longer convex) and reaching past the room was not cut at all (#375)
  // one only within a few centimetres of the edge is clipped as well when it can be: a corner just past the room
  // line (stairs below reaching 2.5 cm beyond the wall's face) crossed the floor's outline, and the floor was not
  // cut at all (#813)
  const parts = holes.flatMap((h) => {
    if (holeInRoom(h, poly) && (!isConvex(h) || holeInRoom(h, poly, 0.002))) return [h];
    if (!isConvex(h)) return [];
    const part = dropRepeats(clipConvex(poly, h));
    return part.length >= 3 && Math.abs(polygonArea(part)) > 0.01 ? [ccw(part)] : [];
  });
  return mergeHoles(parts).map((h) => insetHole(ccw(h), 0.003));
}

/** The items of decoration go last (their lines are then of its fold kind from `from` on). */
function decorLast<T>(items: readonly T[], decor: (item: T) => boolean): { list: T[]; from: number } {
  const own = items.filter((item) => !decor(item));
  return { list: [...own, ...items.filter(decor)], from: own.length };
}

/** The lines from vertex `from` on become decoration's; its walls are never cut, so their cut lines go. */
function decorLines(lines: LineBuffer, from: number): void {
  const p = lines.p.splice(from * 3);
  const c = lines.c.splice(from * 3);
  const f = lines.f.splice(from);
  for (let v = 0; v < f.length; v += 2) {
    if (f[v] >= CUT_OFFSET && f[v] < LOWER_OFFSET) continue;
    lines.p.push(...p.slice(v * 3, v * 3 + 6));
    lines.c.push(...c.slice(v * 3, v * 3 + 6));
    lines.f.push(DECOR_OFFSET, DECOR_OFFSET);
  }
}
