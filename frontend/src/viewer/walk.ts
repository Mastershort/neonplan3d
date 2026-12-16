// Walking through a floor at eye height: walls stop you, doors and passages let you through, a tap on the
// floor walks there (around walls, through doors), dragging looks around, keys and a stick move.
// The geometry part (walls, doors, paths) is plain maths; WalkCamera drives NeonPlan's 3D view.
import { generateWalls, locateOpening, openingHost, type Wall } from "../geometry/walls.ts";
import { DEFAULT_CONTROLS, actionOf, type ClickAction, type WalkControls } from "./walk-controls.ts";
import { centroid, furnitureFootprint, pointInPolygon, STAIR_TYPES, type Building, type Floor, type Room, type Vec2 } from "../model.ts";

export const EYE = 1.62;
const RADIUS = 0.2;
/** How long going up or down a floor by the stairs takes (ms). */
const CLIMB_MS = 1600;
/** The highest step one walks up without noticing (a stair's step, a threshold, a rug); higher things one walks past. */
export const STEP = 0.35;
/** How far the feet must reach toward the next floor before one stands on it (walls, rooms and the view change). */
const FLOOR_SWITCH = 1.0;
const GRAVITY = 9.81;
const JUMP = 3.2;
/** How much lower the eyes are when ducking (Ctrl or C, as in Counter-Strike). */
const CROUCH = 0.55;
/** Turning per pixel of mouse movement while the mouse is caught (radians). */
const MOUSE_TURN = 0.0024;

/** The floors one can walk on (with rooms), lowest first. */
export function walkFloors(b: Building): Floor[] {
  return b.floors.filter((f) => f.rooms.some((r) => r.points.length >= 3)).sort((p, q) => p.elevation - q.elevation);
}

/** The walkable floor above (dir 1) or below (dir -1) a floor, or null. */
export function nextFloor(b: Building, floor: Floor, dir: 1 | -1): Floor | null {
  const list = walkFloors(b);
  const i = list.findIndex((f) => f.id === floor.id);
  return i < 0 ? null : (list[i + dir] ?? null);
}

/** Where one does not arrive on a floor: over a stairwell opening or on a flight of stairs. */
export function stairAreas(floor: Floor): Vec2[][] {
  return floor.furniture.filter((f) => f.type === "stairwell" || STAIR_TYPES.has(f.type)).map((f) => furnitureFootprint(f));
}

/** Rooms the stairs usually end in (by their name): a stair room, a hall, a landing. */
const STAIR_ROOM = /trepp|stair|flur|diele|gang|hall|corridor|landing|podest|escalier|couloir|scala|corridoio|trap/i;

/** True when p lies in the outline or within `margin` of it. */
function nearOutline(p: Vec2, pts: readonly Vec2[], margin: number): boolean {
  if (pointInPolygon(p, pts as Vec2[])) return true;
  for (let i = 0; i < pts.length; i++) if (distanceToSegment(p, pts[i], pts[(i + 1) % pts.length]) < margin) return true;
  return false;
}

/**
 * Where one comes out on another floor by the stairs from p (same plan position): the nearest free spot that lies
 * in a room and not over a stairwell or on a stair, searched in rings around p; null when the floor has none near.
 */
export function arrival(map: FloorMap, p: Vec2, max = 6): Vec2 | null {
  // under the stairwell of the floor above the stairs themselves stand
  const above = nextFloor(map.building, map.floor, 1);
  const areas = [...stairAreas(map.floor), ...(above ? above.furniture.filter((f) => f.type === "stairwell").map((f) => furnitureFootprint(f)) : [])];
  // stairs end in a hall or a stair room rather than in the sauna next to it: other rooms count as further away
  const cost = (q: Vec2, d: number): number => {
    const room = map.roomAt(q);
    return room && STAIR_ROOM.test(room.name) ? d : d + 1.5;
  };
  // a little room around one first (not nose to the wall), in a tight spot less
  for (const room of [0.45, RADIUS + 0.05]) {
    const ok = (q: Vec2) => !!map.roomAt(q) && !map.blocked(q, room) && !areas.some((a) => nearOutline(q, a, 0.35));
    let best: Vec2 | null = ok(p) ? p : null;
    let bestCost = best ? cost(p, 0) : Infinity;
    for (let r = 0.15; r <= max && r < bestCost; r += 0.15) {
      const n = Math.max(8, Math.round((Math.PI * 2 * r) / 0.15));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const q: Vec2 = [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r];
        if (!ok(q)) continue;
        const c = cost(q, r);
        if (c < bestCost) {
          best = q;
          bestCost = c;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/** Triangles of a floor's meshes in floor coordinates (three numbers per corner, no index): `dy` lifts them to plan height. */
export interface MeshData {
  positions: ArrayLike<number>;
  dy: number;
}

const CELL = 0.5;

/**
 * What one can stand on: the flat-ish faces of the floors, stairs and furniture (their tops), sorted into a grid. A
 * step of a staircase is as good as any other surface – stairs made of a plan item's boxes work like built-in ones.
 */
export class Ground {
  private readonly tris: Float32Array;
  private readonly cells = new Map<number, number[]>();

  constructor(meshes: readonly MeshData[]) {
    const out: number[] = [];
    for (const m of meshes) {
      const p = m.positions;
      for (let i = 0; i + 8 < p.length; i += 9) {
        const ax = p[i], ay = p[i + 1] + m.dy, az = p[i + 2];
        const bx = p[i + 3], by = p[i + 4] + m.dy, bz = p[i + 5];
        const cx = p[i + 6], cy = p[i + 7] + m.dy, cz = p[i + 8];
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        // only faces one can stand on (either winding): floors, steps, tops; walls and slopes steeper than ~45° not
        if (len < 1e-9 || Math.abs(ny) / len < 0.7) continue;
        out.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      }
    }
    this.tris = new Float32Array(out);
    for (let t = 0; t < this.tris.length; t += 9) {
      const q = this.tris;
      const x0 = Math.floor(Math.min(q[t], q[t + 3], q[t + 6]) / CELL);
      const x1 = Math.floor(Math.max(q[t], q[t + 3], q[t + 6]) / CELL);
      const z0 = Math.floor(Math.min(q[t + 2], q[t + 5], q[t + 8]) / CELL);
      const z1 = Math.floor(Math.max(q[t + 2], q[t + 5], q[t + 8]) / CELL);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = cellKey(x, z);
        const list = this.cells.get(k);
        if (list) list.push(t);
        else this.cells.set(k, [t]);
      }
    }
  }

  /** Height of the highest surface under (x, z) that is not above `top`, or null where there is none. */
  at(x: number, z: number, top: number): number | null {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return null;
    const q = this.tris;
    let best: number | null = null;
    for (const t of list) {
      const ax = q[t], az = q[t + 2];
      const v0x = q[t + 3] - ax, v0z = q[t + 5] - az;
      const v1x = q[t + 6] - ax, v1z = q[t + 8] - az;
      const den = v0x * v1z - v1x * v0z;
      if (Math.abs(den) < 1e-12) continue;
      const px = x - ax, pz = z - az;
      const u = (px * v1z - v1x * pz) / den;
      const w = (v0x * pz - px * v0z) / den;
      if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      const y = q[t + 1] + (q[t + 4] - q[t + 1]) * u + (q[t + 7] - q[t + 1]) * w;
      if (y <= top + 1e-4 && (best === null || y > best)) best = y;
    }
    return best;
  }
}

function cellKey(x: number, z: number): number {
  return (x + 4096) * 8192 + (z + 4096);
}

interface Solid {
  a: Vec2;
  /** Unit direction along the wall and its length. */
  u: Vec2;
  len: number;
  left: number;
  right: number;
  /** Passable stretches along the wall (doors, passages, French windows). */
  /** Door gaps along the wall, with the door's id (a closed door fills its gap again). */
  gaps: [number, number, string][];
}

/** A piece of furniture standing on the floor, as a turned box (pets walk around it). */
export interface Obstacle {
  c: Vec2;
  /** Unit direction of its width, half width and half depth. */
  u: Vec2;
  hw: number;
  hd: number;
}

export interface DoorNode {
  /** Points on both sides of the opening, a little into each room. */
  p: [Vec2, Vec2];
  centre: Vec2;
  /** The opening's id. */
  id: string;
  /** A door with a leaf (not a bare passage): it can be shut. */
  leaf?: boolean;
}

export class FloorMap {
  readonly solids: Solid[] = [];
  /** Furniture to walk around (only when asked for: the pets do, a person walking through the house does not). */
  readonly obstacles: Obstacle[] = [];
  readonly doors: DoorNode[] = [];
  readonly rooms: Room[];
  readonly walls: Wall[];
  readonly building: Building;
  readonly floor: Floor;

  constructor(building: Building, floor: Floor, obstacles: readonly Obstacle[] = []) {
    this.building = building;
    this.floor = floor;
    this.obstacles.push(...obstacles);
    const s = building.settings;
    this.rooms = floor.rooms.filter((r) => r.points.length >= 3);
    const result = generateWalls(this.rooms, { exterior: s.wall_exterior, interior: s.wall_interior }, floor.walls ?? []);
    this.walls = result.walls;
    const gapsBy = new Map<Wall, [number, number, string][]>();
    for (const o of floor.openings) {
      const passable = o.type !== "window" || o.sill < 0.1;
      if (!passable) continue;
      const host = openingHost(o, floor.rooms, floor.walls ?? []);
      if (!host) continue;
      const at = locateOpening(this.walls, o, host);
      if (!at) continue;
      const w = at.wall;
      const dx = w.b[0] - w.a[0];
      const dz = w.b[1] - w.a[1];
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const c: Vec2 = [w.a[0] + ux * at.s, w.a[1] + uz * at.s];
      // the door points stand 45 cm beyond the wall faces on both sides (normal of the left face: (-uz, ux))
      const nl = w.left + 0.45;
      const nr = w.right + 0.45;
      const pts: [Vec2, Vec2] = [
        [c[0] - uz * nl, c[1] + ux * nl],
        [c[0] + uz * nr, c[1] - ux * nr],
      ];
      // an outer door upstairs leads into the air unless a balcony or terrace is drawn there (#766) – or another room
      // lies behind it: rooms drawn a wall's width apart have "outer" walls between them (#970); outer walls have
      // their room on the left, the outside on the right
      const beyond = (areas: readonly { points: Vec2[] }[]) => areas.some((a) => a.points.length >= 3 && pointInPolygon(pts[1], a.points));
      if (w.exterior && floor.elevation > 0.3 && !beyond(floor.outdoor ?? []) && !beyond(this.rooms)) continue;
      const list = gapsBy.get(w) ?? [];
      list.push([at.s - o.width / 2 + 0.05, at.s + o.width / 2 - 0.05, o.id]);
      gapsBy.set(w, list);
      this.doors.push({ centre: c, p: pts, id: o.id, leaf: o.style !== "passage" });
    }
    for (const w of this.walls) {
      if (w.height !== undefined && w.height < 0.9) continue;
      const dx = w.b[0] - w.a[0];
      const dz = w.b[1] - w.a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      this.solids.push({ a: w.a, u: [dx / len, dz / len], len, left: w.left, right: w.right, gaps: gapsBy.get(w) ?? [] });
    }
  }

  /** Doors shut in the walk (by id): their gap is wall again. */
  closed: ReadonlySet<string> = new Set();

  /**
   * The door one looks at, as in a game's "use": a door with a leaf within reach in front (its middle within about
   * 40° of the view), the nearest first.
   */
  doorAhead(p: Vec2, yaw: number, reach = 1.9): DoorNode | null {
    let best: DoorNode | null = null;
    let bestD = Infinity;
    for (const d of this.doors) {
      if (!d.leaf) continue;
      const dx = d.centre[0] - p[0];
      const dz = d.centre[1] - p[1];
      const dist = Math.hypot(dx, dz);
      if (dist > reach) continue;
      // standing in the doorway, it counts whichever way one looks
      if (dist > 0.35) {
        const off = Math.abs(Math.atan2(Math.sin(Math.atan2(dz, dx) - yaw), Math.cos(Math.atan2(dz, dx) - yaw)));
        if (off > 0.7) continue;
      }
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    return best;
  }

  /** True when a body standing at p touches a wall or a piece of furniture to walk around. */
  blocked(p: Vec2, r = RADIUS): boolean {
    return this.wallAt(p, r) || this.obstacleAt(p, r) !== null;
  }

  /** The piece of furniture a body standing at p would touch. */
  obstacleAt(p: Vec2, r = RADIUS): Obstacle | null {
    for (const o of this.obstacles) {
      const dx = p[0] - o.c[0];
      const dz = p[1] - o.c[1];
      if (Math.abs(dx * o.u[0] + dz * o.u[1]) < o.hw + r && Math.abs(-dx * o.u[1] + dz * o.u[0]) < o.hd + r) return o;
    }
    return null;
  }

  /**
   * Walking at a door a little beside it, one would stick on its frame: as in a game the door draws one in – a step
   * sideways toward its middle, when one heads through it and stands within half a metre of its line. Null when no
   * door is near or the step is blocked too.
   */
  doorNudge(p: Vec2, dx: number, dz: number): Vec2 | null {
    const step = Math.hypot(dx, dz);
    if (step < 1e-6) return null;
    for (const d of this.doors) {
      const cx = d.centre[0] - p[0];
      const cz = d.centre[1] - p[1];
      if (Math.hypot(cx, cz) > 1.0) continue;
      // through the door: from one door point to the other; along the wall: across that
      const nx = d.p[1][0] - d.p[0][0];
      const nz = d.p[1][1] - d.p[0][1];
      const nl = Math.hypot(nx, nz) || 1;
      const tx = -nz / nl;
      const tz = nx / nl;
      // heading through it (toward its line), not along the wall
      const toward = (cx * nx + cz * nz) / nl;
      const heading = (dx * nx + dz * nz) / nl;
      if (Math.abs(heading) < step * 0.5 || Math.sign(heading) !== Math.sign(toward || heading)) continue;
      const off = cx * tx + cz * tz;
      if (Math.abs(off) < 0.005 || Math.abs(off) > 0.5) continue;
      const k = Math.sign(off) * Math.min(Math.abs(off), step);
      const q: Vec2 = [p[0] + tx * k, p[1] + tz * k];
      if (!this.blocked(q)) return q;
    }
    return null;
  }

  /** True when a body standing at p touches a wall. */
  wallAt(p: Vec2, r = RADIUS): boolean {
    for (const s of this.solids) {
      const px = p[0] - s.a[0];
      const pz = p[1] - s.a[1];
      const along = px * s.u[0] + pz * s.u[1];
      if (along < -r || along > s.len + r) continue;
      // left face normal (-uz, ux): positive across = left side
      const across = -px * s.u[1] + pz * s.u[0];
      if (across > s.left + r || across < -s.right - r) continue;
      if (s.gaps.some(([g0, g1, id]) => along > g0 + r * 0.6 && along < g1 - r * 0.6 && !this.closed.has(id))) continue;
      return true;
    }
    return false;
  }

  /** Whether a straight walk from a to b stays clear of walls. */
  clear(a: Vec2, b: Vec2): boolean {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(d / 0.08));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (this.blocked([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])) return false;
    }
    return true;
  }

  roomAt(p: Vec2): Room | null {
    return this.rooms.find((r) => pointInPolygon(p, r.points)) ?? null;
  }

  /**
   * A path from a to b through doors and around furniture (Dijkstra over the door points and the corners of the
   * furniture near the way), or null when b cannot be reached. A goal on a piece of furniture (the cat's place on the
   * sofa) is reached from the free floor beside it with a last hop.
   */
  path(a: Vec2, b: Vec2): Vec2[] | null {
    if (this.clear(a, b)) return [b];
    // starting on a piece of furniture (the cat on the sofa): a hop down to the free floor first
    if (this.obstacles.length && !this.wallAt(a) && this.obstacleAt(a)) {
      const down = this.freeNear(a);
      if (down !== a) {
        const way = this.path(down, b);
        return way ? [down, ...way] : null;
      }
    }
    if (this.obstacles.length && !this.wallAt(b) && this.obstacleAt(b)) {
      const beside = this.freeNear(b);
      if (beside !== b) {
        const way = this.path(a, beside);
        return way ? [...way, b] : null;
      }
    }
    // corners of the furniture along the way, a little outside it (the far ones only cost time)
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const corners = this.obstacles
      .filter((o) => distanceToSegment(o.c, a, b) < 2.5 + Math.max(o.hw, o.hd) || ab > 12)
      .flatMap((o) => {
        const m = RADIUS + 0.12;
        const v: Vec2 = [-o.u[1], o.u[0]];
        return [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([sx, sz]) => [o.c[0] + o.u[0] * sx * (o.hw + m) + v[0] * sz * (o.hd + m), o.c[1] + o.u[1] * sx * (o.hw + m) + v[1] * sz * (o.hd + m)] as Vec2);
      })
      .filter((p) => !this.blocked(p));
    const nodes: Vec2[] = [a, b, ...this.doors.flatMap((d) => d.p).filter((p) => !this.blocked(p)), ...corners];
    const n = nodes.length;
    const dist = new Array<number>(n).fill(Infinity);
    const prev = new Array<number>(n).fill(-1);
    const done = new Array<boolean>(n).fill(false);
    dist[0] = 0;
    const edge = new Map<string, boolean>();
    const ok = (i: number, j: number) => {
      const k = i < j ? `${i}:${j}` : `${j}:${i}`;
      let v = edge.get(k);
      if (v === undefined) {
        v = this.clear(nodes[i], nodes[j]);
        edge.set(k, v);
      }
      return v;
    };
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0) return null;
      if (u === 1) break;
      done[u] = true;
      for (let v = 0; v < n; v++) {
        if (done[v] || v === u) continue;
        const d = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
        if (dist[u] + d >= dist[v]) continue;
        if (!ok(u, v)) continue;
        dist[v] = dist[u] + d;
        prev[v] = u;
      }
    }
    const out: Vec2[] = [];
    for (let i = 1; i > 0; i = prev[i]) out.unshift(nodes[i]);
    return out;
  }

  /**
   * A good place to start: the largest room (usually the living room – the best first impression), looking
   * across it; `entrance` starts just inside the front door instead.
   */
  start(entrance = false): { p: Vec2; yaw: number } {
    for (const o of entrance ? this.floor.openings : []) {
      if (o.type !== "door") continue;
      const host = openingHost(o, this.floor.rooms, this.floor.walls ?? []);
      if (!host) continue;
      const at = locateOpening(this.walls, o, host);
      if (!at || !at.wall.exterior) continue;
      const w = at.wall;
      const dx = w.b[0] - w.a[0];
      const dz = w.b[1] - w.a[1];
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const c: Vec2 = [w.a[0] + ux * at.s, w.a[1] + uz * at.s];
      // exterior walls have their room on the left
      const p: Vec2 = [c[0] - uz * (w.left + 0.9), c[1] + ux * (w.left + 0.9)];
      if (this.blocked(p)) continue;
      return { p, yaw: this.openYaw(p, Math.atan2(ux, -uz)) };
    }
    const big = [...this.rooms].sort((p, q) => area(q) - area(p))[0];
    const c = big ? this.freeNear(centroid(big.points)) : ([0, 0] as Vec2);
    return { p: c, yaw: this.openYaw(c, null, big && pointInPolygon(c, big.points) ? big.points : null) };
  }

  /**
   * How far one sees from p in a direction before a wall (up to max metres). With `within` the look ends where it
   * leaves that outline: a start that looks across its room, not out of it through a terrace door.
   */
  sight(p: Vec2, yaw: number, max = 9, within: Vec2[] | null = null): number {
    const dx = Math.cos(yaw);
    const dz = Math.sin(yaw);
    for (let d = 0.2; d < max; d += 0.15) {
      const q: Vec2 = [p[0] + dx * d, p[1] + dz * d];
      if (this.blocked(q, 0.05) || (within && !pointInPolygon(q, within))) return d;
    }
    return max;
  }

  /** The direction with the widest view from p (a wish direction counts a little more). */
  openYaw(p: Vec2, wish: number | null = null, within: Vec2[] | null = null): number {
    let best = wish ?? 0;
    let score = -1;
    for (let i = 0; i < 24; i++) {
      const yaw = (i / 24) * Math.PI * 2;
      let s = this.sight(p, yaw, 9, within);
      if (wish !== null) {
        let d = Math.abs(yaw - wish) % (Math.PI * 2);
        if (d > Math.PI) d = Math.PI * 2 - d;
        s *= 1.25 - (d / Math.PI) * 0.5;
      }
      if (s > score) {
        score = s;
        best = yaw;
      }
    }
    return best;
  }

  /** A free spot near p (the middle of a room may hold a table – walls only matter here). */
  freeNear(p: Vec2): Vec2 {
    if (!this.blocked(p)) return p;
    for (let r = 0.2; r < 2; r += 0.2) for (let a = 0; a < 6.28; a += 0.5) {
      const q: Vec2 = [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r];
      if (!this.blocked(q)) return q;
    }
    return p;
  }
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ex = b[0] - a[0];
  const ez = b[1] - a[1];
  const l2 = ex * ex + ez * ez || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / l2));
  return Math.hypot(p[0] - (a[0] + ex * t), p[1] - (a[1] + ez * t));
}

function area(r: Room): number {
  let a = 0;
  const pts = r.points;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    a += x0 * z1 - x1 * z0;
  }
  return Math.abs(a / 2);
}

// ------------------------------------------------------------------ the camera

/** The parts of NeonPlan's viewer the walk takes over (private there, reached at run time). */
interface ViewerInternals {
  camera: { position: { set(x: number, y: number, z: number): void; x: number; y: number; z: number }; lookAt(x: number, y: number, z: number): void; fov: number; near: number; updateProjectionMatrix(): void; aspect: number };
  controls: { update(now: number): boolean; view: { target: { x: number; y: number; z: number; set(x: number, y: number, z: number): void }; radius: number; theta: number; phi: number } };
  floorMap: Map<string, { y: number; floor: Floor; mask: { standing: { value: number }; glass: { value: number } }; floorMesh: MeshLike; wallMesh: MeshLike }>;
  floors: { mask: { standing: { value: number }; glass: { value: number } } }[];
  labels: HTMLElement;
  renderer: { domElement: HTMLCanvasElement };
  invalidate(): void;
  updateWalls(): void;
  /** What lies under a point of the stage: a device (its entity) or a room. */
  pick(x: number, y: number, devices?: boolean): { entity: string } | { floorId: string; roomId: string | null } | null;
  /** The device pin placed nearest the spot under a point (for things without a device of their own). */
  pinNear?(x: number, y: number): { entity: string } | null;
  /** Devices flash briefly when tapped (entity → until, performance.now). */
  flashes: Map<string, number>;
  options: { onDeviceTap?: (entity: string, x: number, y: number) => void };
}

interface MeshLike {
  geometry: { uuid: string; getAttribute(name: string): { array: ArrayLike<number> } | undefined };
}

export interface WalkState {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
}

export class WalkCamera {
  state: WalkState;
  private path: Vec2[] = [];
  private keys = new Set<string>();
  private stick: { x: number; y: number } | null = null;
  private raf = 0;
  private last = 0;
  private origUpdate: ViewerInternals["controls"]["update"];
  private origWalls: () => void;
  private origFov: number;
  private origNear: number;
  private onRoom: (room: Room | null) => void;
  /** The view shows another floor (half way up or down the stairs). */
  private onFloor: (floor: Floor) => void;
  /** Going up or down the stairs: plan position and eye height glide over to the other floor. */
  private climbing: { from: Vec2; to: Vec2; y0: number; y1: number; t0: number; map: FloorMap; shown: boolean } | null = null;
  private climbY: number | null = null;
  /** Plan height of the feet, and how fast one falls (or rises, after a jump). */
  private foot: number;
  private vy = 0;
  private jumpWish = false;
  /** Ducking: 0 standing, 1 down (eased). */
  private crouch = 0;
  /** Walls and rooms per floor (made once), and what one can stand on per floor (made again when its meshes change). */
  private maps = new Map<string, FloorMap>();
  private grounds = new Map<string, { key: string; ground: Ground }>();
  /** The mouse is caught (pointer lock): moving it turns the view, like in a game. */
  private locked = false;
  private unlockedAt = 0;
  /** When the sight last looked for a device under it (performance.now), and whether one is there. */
  private aimAt = 0;
  private roomId: string | null = null;
  private listeners: [EventTarget, string, EventListener, boolean][] = [];
  /** Turning toward the walking direction while a path is followed. */
  private turnTo: number | null = null;

  private readonly v: ViewerInternals;
  map: FloorMap;
  private readonly surface: HTMLElement;

  /** The keys down now (by place on the keyboard) and the action each does. */
  private held = new Map<string, string>();
  private clearKeys(): void {
    this.keys.clear();
    this.held.clear();
  }
  /** Keys, clicks and mouse as set in the walk's ⚙ panel. */
  private controls: WalkControls;
  /** A click on a device in the sight (left or right button, as the controls say); without it a click switches. */
  private onUse: ((entity: string, x: number, y: number, what: Exclude<ClickAction, "none">) => void) | null;
  /** The keys rest (the ⚙ panel listens for a key to set). */
  paused = false;
  /** Doors shut while walking (shared by the maps of all floors). */
  private closedDoors = new Set<string>();
  /** A door was opened or shut ("use" key, or a click with nothing else in the sight). */
  private onDoor: ((id: string, open: boolean) => void) | null;

  constructor(
    v: ViewerInternals,
    map: FloorMap,
    surface: HTMLElement,
    opts: {
      onRoom: (room: Room | null) => void;
      onFloor?: (floor: Floor) => void;
      start?: WalkState;
      controls?: WalkControls;
      onUse?: (entity: string, x: number, y: number, what: Exclude<ClickAction, "none">) => void;
      onDoor?: (id: string, open: boolean) => void;
      /** Doors shut when the walk starts (they stop one until opened). */
      closedDoors?: Iterable<string>;
    },
  ) {
    this.v = v;
    this.onDoor = opts.onDoor ?? null;
    for (const id of opts.closedDoors ?? []) this.closedDoors.add(id);
    map.closed = this.closedDoors;
    this.controls = opts.controls ?? DEFAULT_CONTROLS;
    this.onUse = opts.onUse ?? null;
    this.map = map;
    this.surface = surface;
    this.onRoom = opts.onRoom;
    this.onFloor = opts.onFloor ?? (() => {});
    const s = opts.start ?? (() => {
      const st = map.start();
      return { x: st.p[0], z: st.p[1], yaw: st.yaw, pitch: -0.05 };
    })();
    this.state = { ...s };
    this.maps.set(map.floor.id, map);
    this.foot = map.floor.elevation;
    this.origUpdate = v.controls.update;
    this.origWalls = v.updateWalls;
    this.origFov = v.camera.fov;
    this.origNear = v.camera.near;
    // NeonPlan's frame calls these: the walk owns the camera, walls stand whole and opaque
    v.controls.update = () => this.apply();
    v.updateWalls = () => {
      for (const fv of v.floors) {
        fv.mask.standing.value = 0xffff;
        fv.mask.glass.value = 0;
      }
    };
    v.camera.fov = 72;
    v.camera.near = 0.05;
    v.camera.updateProjectionMatrix();
    v.labels.style.visibility = "hidden";
    this.bind();
    this.foot = this.groundAt(this.state.x, this.state.z, this.foot + STEP) ?? this.foot;
    this.reportRoom();
    v.invalidate();
  }

  /** Walls and rooms of a floor (kept: they are made from the plan, which does not change while one walks). */
  private mapOf(floor: Floor): FloorMap {
    let m = this.maps.get(floor.id);
    if (!m) {
      m = new FloorMap(this.map.building, floor);
      m.closed = this.closedDoors;
      this.maps.set(floor.id, m);
    }
    return m;
  }

  /** The surfaces of a floor as the viewer shows them (made again when its meshes are rebuilt). */
  private groundOf(floor: Floor): Ground | null {
    const fv = this.v.floorMap.get(floor.id);
    if (!fv?.floorMesh || !fv.wallMesh) return null;
    const key = `${fv.floorMesh.geometry.uuid}:${fv.wallMesh.geometry.uuid}`;
    const had = this.grounds.get(floor.id);
    if (had?.key === key) return had.ground;
    const meshes: MeshData[] = [];
    for (const m of [fv.floorMesh, fv.wallMesh]) {
      const pos = m.geometry.getAttribute("position");
      if (pos) meshes.push({ positions: pos.array, dy: floor.elevation });
    }
    const ground = new Ground(meshes);
    this.grounds.set(floor.id, { key, ground });
    return ground;
  }

  /** Where the feet stand at (x, z): the highest surface not above `top`, on this floor or the ones next to it. */
  private groundAt(x: number, z: number, top: number): number | null {
    let best: number | null = null;
    const f = this.map.floor;
    for (const fl of [f, nextFloor(this.map.building, f, -1), nextFloor(this.map.building, f, 1)]) {
      if (!fl) continue;
      const y = this.groundOf(fl)?.at(x, z, top) ?? null;
      if (y !== null && (best === null || y > best)) best = y;
    }
    return best;
  }

  /** The device in the middle of the view (the sight), with the stage point it was found at. */
  private aimed(): { entity: string; x: number; y: number } | null {
    const r = this.v.renderer.domElement.getBoundingClientRect();
    const x = r.width / 2;
    const y = r.height / 2;
    const hit = this.v.pick(x, y, true);
    if (hit && "entity" in hit) return { entity: hit.entity, x, y };
    // nothing of its own there (a boiler drawn with the room's furniture): the device whose pin stands at it
    const pin = this.v.pinNear?.(x, y);
    return pin ? { entity: pin.entity, x, y } : null;
  }

  /** New keys, clicks or mouse speed (from the ⚙ panel), at once. */
  /** The thumb presses the remote's key; with something in the sight its light sends. */
  private pressTimer: ReturnType<typeof setTimeout> | undefined;
  private press(sends: boolean): void {
    const cl = this.surface.classList;
    cl.remove("press", "beam");
    void this.surface.offsetWidth; // start the animation again on a quick second click
    cl.add("press");
    if (sends) cl.add("beam");
    clearTimeout(this.pressTimer);
    this.pressTimer = setTimeout(() => cl.remove("press", "beam"), 380);
  }

  /**
   * Opens or shuts the door in front, as "use" does in a game. A door does not shut on one standing in it. Returns
   * the door's id, or null when no door is in reach.
   */
  useDoor(): string | null {
    const s = this.state;
    const d = this.map.doorAhead([s.x, s.z], s.yaw);
    if (!d) return null;
    const open = this.closedDoors.has(d.id);
    if (open) this.closedDoors.delete(d.id);
    else {
      this.closedDoors.add(d.id);
      if (this.map.blocked([s.x, s.z])) {
        this.closedDoors.delete(d.id);
        return null;
      }
    }
    this.onDoor?.(d.id, open);
    this.kick();
    return d.id;
  }

  /** Whether a door is shut in the walk. */
  doorShut(id: string): boolean {
    return this.closedDoors.has(id);
  }

  setControls(c: WalkControls): void {
    this.controls = c;
    this.clearKeys();
  }

  /** Lets the caught mouse go (to work a dialog). */
  release(): void {
    if (this.locked) document.exitPointerLock?.();
  }

  /** Catches the mouse again (after a small device window closed: one walks on where one stood). */
  catch(): void {
    if (this.locked) return;
    const asked = this.surface.requestPointerLock?.() as unknown as Promise<void> | undefined;
    asked?.catch?.(() => {});
  }

  /** True while the mouse is caught, or was let go just now (the Escape that freed it does not end the walk too). */
  holdsEscape(): boolean {
    return this.locked || performance.now() - this.unlockedAt < 500;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    if (this.locked) document.exitPointerLock?.();
    for (const [t, type, fn, capture] of this.listeners) t.removeEventListener(type, fn, capture);
    this.v.controls.update = this.origUpdate;
    this.v.updateWalls = this.origWalls;
    this.v.camera.fov = this.origFov;
    this.v.camera.near = this.origNear;
    this.v.camera.updateProjectionMatrix();
    this.v.labels.style.visibility = "";
    this.v.invalidate();
  }

  setMap(map: FloorMap, start?: WalkState): void {
    map.closed = this.closedDoors;
    this.map = map;
    this.maps.set(map.floor.id, map);
    this.path = [];
    const s = start ?? (() => {
      const st = map.start();
      return { x: st.p[0], z: st.p[1], yaw: st.yaw, pitch: -0.05 };
    })();
    this.state = { ...s };
    this.vy = 0;
    this.foot = this.groundAt(s.x, s.z, map.floor.elevation + STEP) ?? map.floor.elevation;
    this.reportRoom();
    this.kick();
  }

  private floorY(): number {
    if (this.climbY !== null) return this.climbY;
    // the floor one stands on is shown at its own height (offset 0), and so are those below it while walking
    const fv = this.v.floorMap.get(this.map.floor.id);
    return this.foot + (fv?.y ?? 0) + EYE - this.crouch * CROUCH;
  }

  /** The floor one would reach by the stairs up (1) or down (-1), or null. */
  floorBeyond(dir: 1 | -1): Floor | null {
    return nextFloor(this.map.building, this.map.floor, dir);
  }

  /**
   * Up or down the stairs to the next floor: the walker glides there and comes out at the nearest free spot in a
   * room (not over the stairwell). False when there is no floor that way or no place to stand on it.
   */
  climb(dir: 1 | -1): boolean {
    if (this.climbing) return false;
    const target = this.floorBeyond(dir);
    if (!target) return false;
    const map = this.mapOf(target);
    const from: Vec2 = [this.state.x, this.state.z];
    const to = arrival(map, from);
    if (!to) return false;
    // the floor one stands on is shown at its own height (offset 0) – the other one will be too, once it is shown
    const y0 = this.floorY();
    this.climbing = { from, to, y0, y1: target.elevation + EYE, t0: performance.now(), map, shown: false };
    this.vy = 0;
    this.path = [];
    this.turnTo = null;
    this.kick();
    return true;
  }

  /** One step of the climb; true while it goes on. */
  private stepClimb(now: number): boolean {
    const c = this.climbing;
    if (!c) return false;
    const t = Math.min(1, (now - c.t0) / CLIMB_MS);
    const e = t * t * (3 - 2 * t);
    this.state.x = c.from[0] + (c.to[0] - c.from[0]) * e;
    this.state.z = c.from[1] + (c.to[1] - c.from[1]) * e;
    this.climbY = c.y0 + (c.y1 - c.y0) * e;
    if (!c.shown && t >= 0.5) {
      c.shown = true;
      this.onFloor(c.map.floor);
    }
    if (t < 1) return true;
    this.climbing = null;
    this.climbY = null;
    this.map = c.map;
    this.foot = this.groundAt(c.to[0], c.to[1], c.map.floor.elevation + STEP) ?? c.map.floor.elevation;
    this.roomId = null;
    this.reportRoom();
    // arrived: turn toward where there is something to see (the way one looked counts a little more)
    this.turnTo = c.map.openYaw(c.to, this.state.yaw);
    return false;
  }

  /** Sets the camera (called by the viewer's frame); true while it still moves. */
  private apply(): boolean {
    const { x, z, yaw, pitch } = this.state;
    const y = this.floorY();
    const cp = Math.cos(pitch);
    this.v.camera.position.set(x, y, z);
    this.v.camera.lookAt(x + Math.cos(yaw) * cp, y + Math.sin(pitch), z + Math.sin(yaw) * cp);
    // keep the orbit view near the walker, so leaving the walk flies out from here
    this.v.controls.view.target.set(x, y - EYE, z);
    return false;
  }

  /** Walk to a point on the floor (through doors when needed). */
  goTo(p: Vec2): boolean {
    const path = this.map.path([this.state.x, this.state.z], this.map.freeNear(p));
    if (!path) return false;
    this.path = path;
    this.kick();
    return true;
  }

  goToRoom(room: Room): boolean {
    return this.goTo(centroid(room.points));
  }

  private kick(): void {
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame((t) => this.tick(t));
    }
    this.v.invalidate();
  }

  private tick(now: number): void {
    this.raf = 0;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // on the stairs the walk keys wait until one has arrived
    if (this.climbing) {
      // one frame more after arriving: it starts turning toward the open view
      this.stepClimb(now);
      this.v.invalidate();
      this.raf = requestAnimationFrame((t) => this.tick(t));
      return;
    }
    let moving = false;
    const s = this.state;
    const x0 = s.x;
    const z0 = s.z;
    // keys and stick: forward/back and sideways relative to the view
    let fwd = 0;
    let side = 0;
    let turn = 0;
    if (this.keys.has("forward")) fwd += 1;
    if (this.keys.has("back")) fwd -= 1;
    if (this.keys.has("left")) side -= 1;
    if (this.keys.has("right")) side += 1;
    if (this.keys.has("turn_left")) turn -= 1;
    if (this.keys.has("turn_right")) turn += 1;
    if (this.stick) {
      fwd += -this.stick.y;
      turn += this.stick.x * 0.9;
    }
    if (turn) {
      s.yaw += turn * 1.6 * dt;
      moving = true;
    }
    if (fwd || side) {
      this.path = [];
      this.turnTo = null;
      const len = Math.hypot(fwd, side);
      if (len > 1) {
        fwd /= len;
        side /= len;
      }
      // as in Counter-Strike: running is the normal pace, Shift sneaks, ducking creeps
      const speed = (this.ducking() ? 0.7 : this.keys.has("sneak") ? 1.2 : 3.0) * dt;
      const dx = (Math.cos(s.yaw) * fwd - Math.sin(s.yaw) * side) * speed;
      const dz = (Math.sin(s.yaw) * fwd + Math.cos(s.yaw) * side) * speed;
      this.move(dx, dz);
      moving = true;
    } else if (this.path.length) {
      const [tx, tz] = this.path[0];
      const dx = tx - s.x;
      const dz = tz - s.z;
      const d = Math.hypot(dx, dz);
      const step = 1.4 * dt;
      if (d <= step) {
        s.x = tx;
        s.z = tz;
        this.path.shift();
      } else {
        s.x += (dx / d) * step;
        s.z += (dz / d) * step;
        this.turnTo = Math.atan2(dz, dx);
      }
      moving = true;
    }
    if (this.turnTo !== null) {
      let d = this.turnTo - s.yaw;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      if (Math.abs(d) < 0.01) this.turnTo = null;
      else {
        s.yaw += d * Math.min(1, dt * 4);
        moving = true;
      }
      if (!this.path.length && Math.abs(d) < 0.05) this.turnTo = null;
    }
    if (this.fall(dt)) moving = true;
    // down and up again in a moment, like in a game
    const duck = this.ducking() ? 1 : 0;
    if (Math.abs(duck - this.crouch) > 0.001) {
      this.crouch += (duck - this.crouch) * Math.min(1, dt * 12);
      if (Math.abs(duck - this.crouch) <= 0.001) this.crouch = duck;
      moving = true;
    }
    this.changeFloor();
    this.reportRoom();
    // the hand with the remote sways while one walks (faster when running)
    const stepped = Math.hypot(s.x - x0, s.z - z0) > 1e-4;
    this.surface.classList.toggle("walking", stepped);
    this.surface.classList.toggle("running", stepped && !this.keys.has("sneak") && !this.ducking());
    this.v.invalidate();
    if (moving || this.keys.size || this.stick) this.raf = requestAnimationFrame((t) => this.tick(t));
  }

  /**
   * The feet follow the ground: up a step smoothly, down a step or over an edge falling (down the stairs, into a
   * stairwell), and a jump. True while they still move.
   */
  private fall(dt: number): boolean {
    const s = this.state;
    const ground = this.groundAt(s.x, s.z, this.foot + STEP);
    // nothing under one (out in the garden beyond what is drawn): one walks on at the same height
    const g = ground ?? this.foot;
    const standing = this.vy <= 0 && this.foot - g < 0.01;
    if (this.jumpWish && standing) this.vy = JUMP;
    this.jumpWish = false;
    if (this.vy > 0 || g < this.foot - 0.001) {
      this.vy -= GRAVITY * dt;
      this.foot += this.vy * dt;
      if (this.foot <= g) {
        this.foot = g;
        this.vy = 0;
      }
      return true;
    }
    if (g > this.foot + 0.001) {
      // up a step: quickly, but not in one jump (the view would jerk on every step)
      this.foot += Math.max(0.01, (g - this.foot) * Math.min(1, dt * 16));
      if (this.foot > g) this.foot = g;
      this.vy = 0;
      return true;
    }
    this.foot = g;
    this.vy = 0;
    return false;
  }

  private ducking(): boolean {
    return this.keys.has("duck");
  }

  /** Up the stairs far enough, one stands on the floor above (its walls and rooms count); down, on the one below. */
  private changeFloor(): void {
    const b = this.map.building;
    const f = this.map.floor;
    const up = nextFloor(b, f, 1);
    const down = nextFloor(b, f, -1);
    const to = up && this.foot > up.elevation - FLOOR_SWITCH ? up : down && this.foot < f.elevation - FLOOR_SWITCH ? down : null;
    if (!to) return;
    const map = this.mapOf(to);
    // not into a wall of the other floor: one more step first
    if (map.wallAt([this.state.x, this.state.z])) return;
    this.map = map;
    this.roomId = null;
    this.onFloor(to);
  }

  private move(dx: number, dz: number): void {
    const s = this.state;
    const p: Vec2 = [s.x + dx, s.z + dz];
    if (!this.map.blocked(p)) {
      s.x = p[0];
      s.z = p[1];
      return;
    }
    // stuck on a door's frame: the door draws one in
    const q = this.map.doorNudge([s.x, s.z], dx, dz);
    if (q) {
      s.x = q[0];
      s.z = q[1];
      return;
    }
    // slide along the wall (a slide of next to nothing is no way on)
    const step = Math.hypot(dx, dz);
    if (Math.abs(dx) > step * 0.05 && !this.map.blocked([s.x + dx, s.z])) s.x += dx;
    else if (Math.abs(dz) > step * 0.05 && !this.map.blocked([s.x, s.z + dz])) s.z += dz;
  }

  private reportRoom(): void {
    const room = this.map.roomAt([this.state.x, this.state.z]);
    const id = room?.id ?? null;
    if (id !== this.roomId) {
      this.roomId = id;
      this.onRoom(room);
    }
  }

  setStick(v: { x: number; y: number } | null): void {
    this.stick = v;
    this.kick();
  }

  /** Point on the floor under a screen position of the surface (null above the horizon). */
  private floorPoint(cx: number, cy: number): Vec2 | null {
    const rect = this.surface.getBoundingClientRect();
    const nx = ((cx - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((cy - rect.top) / rect.height) * 2;
    const { yaw, pitch, x, z } = this.state;
    const fov = (this.v.camera.fov * Math.PI) / 180;
    const th = Math.tan(fov / 2);
    const aspect = rect.width / rect.height;
    // camera basis: forward f, right r, up u
    const cp = Math.cos(pitch);
    const f = [Math.cos(yaw) * cp, Math.sin(pitch), Math.sin(yaw) * cp];
    const r = [-Math.sin(yaw), 0, Math.cos(yaw)];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    // u points down with this cross order; flip it
    const up = [-u[0], -u[1], -u[2]];
    const dir = [f[0] + r[0] * nx * th * aspect + up[0] * ny * th, f[1] + r[1] * nx * th * aspect + up[1] * ny * th, f[2] + r[2] * nx * th * aspect + up[2] * ny * th];
    if (dir[1] >= -0.02) return null;
    const t = EYE / -dir[1];
    return [x + dir[0] * t, z + dir[2] * t];
  }

  private bind(): void {
    const on = (t: EventTarget, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.listeners.push([t, type, fn as EventListener, !!opts?.capture]);
    };
    let drag: { x: number; y: number; moved: boolean; id: number } | null = null;
    // the mouse is caught with a click and turns the view like in a game (Escape lets it go); fingers drag and tap
    const root = this.surface.getRootNode() as Document | ShadowRoot;
    const caught = () => root.pointerLockElement === this.surface || document.pointerLockElement === this.surface;
    on(document, "pointerlockchange", () => {
      const now = caught();
      if (this.locked && !now) {
        this.unlockedAt = performance.now();
        this.clearKeys();
      }
      this.locked = now;
      this.surface.classList.toggle("locked", now);
      if (!now) this.surface.classList.remove("aim");
    });
    on(this.surface, "contextmenu", (e: Event) => {
      if (this.locked) e.preventDefault();
    });
    on(document, "mousemove", (e: MouseEvent) => {
      if (!this.locked) return;
      const k = MOUSE_TURN * this.controls.sensitivity;
      this.state.yaw += e.movementX * k;
      this.state.pitch = Math.max(-1.45, Math.min(1.45, this.state.pitch - e.movementY * k * (this.controls.invertY ? -1 : 1)));
      this.turnTo = null;
      this.v.invalidate();
      // the sight lights up over something one can switch (looked for now and then: a ray through the house costs)
      const now = performance.now();
      if (now - this.aimAt > 120) {
        this.aimAt = now;
        requestAnimationFrame(() => this.surface.classList.toggle("aim", this.locked && this.aimed() !== null));
      }
    });
    on(this.surface, "pointerdown", (e: PointerEvent) => {
      if (e.pointerType === "mouse") {
        if (!this.locked) {
          if (e.button !== 0) return;
          const asked = this.surface.requestPointerLock?.() as unknown as Promise<void> | undefined;
          asked?.catch?.(() => {});
          return;
        }
        // caught: a click works the lamp or device in the sight – the left button as set, the right one as set
        // (switch it, or open its details); the mouse stays caught until Escape
        const what = e.button === 0 ? this.controls.click : e.button === 2 ? this.controls.rightClick : "none";
        if (what === "none") return;
        const hit = this.aimed();
        // nothing to work in the sight: a door in front opens or shuts (as "use" does)
        if (!hit) {
          this.press(e.button === 0 && this.useDoor() !== null);
          return;
        }
        this.press(true);
        this.v.flashes.set(hit.entity, performance.now() + 600);
        this.v.invalidate();
        if (this.onUse) this.onUse(hit.entity, hit.x, hit.y, what);
        else if (what === "toggle") this.v.options.onDeviceTap?.(hit.entity, hit.x, hit.y);
        return;
      }
      if (drag) return;
      drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      this.surface.setPointerCapture?.(e.pointerId);
    });
    on(this.surface, "pointermove", (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      // drag the world: moving right turns the view left (like grabbing the scene)
      const k = (this.v.camera.fov * Math.PI) / 180 / this.surface.clientHeight;
      this.state.yaw -= dx * k * 1.1;
      this.state.pitch = Math.max(-1.0, Math.min(0.8, this.state.pitch + dy * k * 1.1));
      this.turnTo = null;
      this.v.invalidate();
    });
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const tap = !drag.moved;
      drag = null;
      if (tap && !this.climbing) {
        const p = this.floorPoint(e.clientX, e.clientY);
        if (p && this.map.roomAt(p)) this.goTo(p);
      }
    };
    on(this.surface, "pointerup", up);
    on(this.surface, "pointercancel", () => (drag = null));
    on(
      this.surface,
      "wheel",
      (e: WheelEvent) => {
        e.preventDefault();
        if (this.climbing) return;
        const s = this.state;
        const step = Math.max(-0.6, Math.min(0.6, -e.deltaY / 300));
        this.path = [];
        this.move(Math.cos(s.yaw) * step, Math.sin(s.yaw) * step);
        this.reportRoom();
        this.v.invalidate();
      },
      { passive: false },
    );
    // the walk's keys come first: the page's own shortcuts on W, A, S, D … stay quiet while walking
    // (caught on the way down, before anything else hears them)
    // keys by their place on the keyboard (as the ⚙ panel sets them); the action each one does is held
    const typing = (e: KeyboardEvent) => !!(e.composedPath()[0] as HTMLElement)?.closest?.("input, textarea, select");
    on(
      window,
      "keydown",
      (e: KeyboardEvent) => {
        if (this.paused || typing(e) || e.metaKey) return;
        const action = actionOf(this.controls, e.code);
        // Ctrl ducks (as in Counter-Strike), so Ctrl with a walk key still walks; Ctrl or Alt with anything else is
        // the page's
        if (!action || (e.altKey && !e.code.startsWith("Alt"))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (action === "jump") {
          if (!e.repeat && !this.climbing) {
            this.jumpWish = true;
            this.kick();
          }
          return;
        }
        // up or down the stairs to the next floor
        if (action === "up" || action === "down") {
          if (!e.repeat) this.climb(action === "up" ? 1 : -1);
          return;
        }
        // open or shut the door in front
        if (action === "use") {
          if (!e.repeat && !this.climbing && this.useDoor()) this.press(true);
          return;
        }
        this.held.set(e.code, action);
        this.keys.add(action);
        this.kick();
      },
      { capture: true },
    );
    on(
      window,
      "keyup",
      (e: KeyboardEvent) => {
        const action = this.held.get(e.code);
        if (!action) return;
        this.held.delete(e.code);
        // another key for the same action may still be down
        if (![...this.held.values()].includes(action)) this.keys.delete(action);
        e.stopImmediatePropagation();
      },
      { capture: true },
    );
    on(window, "blur", () => this.keys.clear());
  }
}
