import assert from "node:assert/strict";
import { test } from "node:test";
import type { BufferGeometry } from "three";
import type { Floor, Furniture, Opening, Room, Vec2 } from "../model.ts";
import { newFloor, pointInPolygon, stairsULayout } from "../model.ts";
import { generateWalls } from "../geometry/walls.ts";
import { buildFloorGeometry, buildLid, clipAlong, facingGroups, packStairHole, stairHoles, stairHoleParts, wallHeight } from "./build.ts";
import { setNaturalPalette } from "./palette.ts";
import { setPlanItems, type PackItem } from "../packs.ts";
import type { PlacedSurroundings } from "../surroundings.ts";

const EXT = 0.24;
const INT = 0.12;

function rect(id: string, x0: number, z0: number, x1: number, z1: number): Room {
  return { id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], floor_material: "wood" };
}

function floorWith(rooms: Room[], openings: Opening[] = [], furniture: Furniture[] = []): Floor {
  return { ...newFloor("f", "Floor", 0), rooms, openings, furniture };
}

function opening(type: "door" | "window", room_id: string, edge: number, offset: number, width: number): Opening {
  return { id: `${type}${edge}`, room_id, edge, offset, width, type, sill: type === "door" ? 0 : 0.9, height: type === "door" ? 2.05 : 1.3, hinge: "left", leaves: 1, swing: "in", cover: null, contact: null, contact2: null, tilt: null };
}

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

/** Line segments as [x0, y0, z0, x1, y1, z1, fold]. */
function segments(g: BufferGeometry): number[][] {
  const p = g.getAttribute("position");
  const f = g.getAttribute("fold");
  const out: number[][] = [];
  for (let i = 0; i < p.count; i += 2) out.push([p.getX(i), p.getY(i), p.getZ(i), p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1), f.getX(i)]);
  return out;
}

const vertical = (s: number[]) => Math.abs(s[0] - s[3]) < 1e-9 && Math.abs(s[2] - s[5]) < 1e-9;
const atY = (s: number[], y: number) => Math.abs(s[1] - y) < 1e-6 && Math.abs(s[4] - y) < 1e-6;
const length = (s: number[]) => Math.hypot(s[3] - s[0], s[4] - s[1], s[5] - s[2]);

/** Total area of a triangle soup in the x/z plane. */
function area(g: BufferGeometry): number {
  const p = g.getAttribute("position");
  let sum = 0;
  for (let i = 0; i < p.count; i += 3) {
    const ax = p.getX(i);
    const az = p.getZ(i);
    sum += Math.abs((p.getX(i + 1) - ax) * (p.getZ(i + 2) - az) - (p.getX(i + 2) - ax) * (p.getZ(i + 1) - az)) / 2;
  }
  return sum;
}

test("a single room has corner lines at its four inner and four outer corners", () => {
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3)]), EXT, INT);
  const segs = segments(geo.lines);
  // lower part of each corner line is always visible
  assert.equal(segs.filter((s) => vertical(s) && s[6] === -1).length, 8);
  // the base outline runs along both faces of the wall ring, without the mitre joints
  assert.equal(segs.filter((s) => atY(s, 0.004)).length, 8);
});

test("a straight outer face across a T-joint gets no corner line", () => {
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)]), EXT, INT);
  const corners = segments(geo.lines).filter((s) => vertical(s) && s[6] === -1);
  // 4 outer corners + 4 inner corners per room; the interior wall meets the outer walls in T-joints
  assert.equal(corners.length, 12);
  assert.ok(!corners.some((s) => Math.abs(s[0] - 4) < 1e-6 && (Math.abs(s[2] + EXT) < 1e-6 || Math.abs(s[2] - 3 - EXT) < 1e-6)));
});

test("baked wall shadows cover every wall face inside a room and nothing outside", () => {
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)]), EXT, INT);
  const half = INT / 2;
  const lengthA = 2 * (4 - half) + 3 + 3;
  const lengthB = 2 * (3 - half) + 3 + 3;
  near(area(geo.shadow), (lengthA + lengthB) * 0.42, 1e-4);
});

test("walls are grouped into fold buckets: one per exterior direction plus the interior walls", () => {
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)]), EXT, INT);
  assert.equal(geo.buckets.filter((b) => b).length, 4);
  assert.equal(geo.buckets.length, 5);
  const segs = segments(geo.lines);
  geo.buckets.forEach((_, b) => {
    // top edges stand with their bucket, cut edges show when it folds
    assert.ok(segs.some((s) => atY(s, 2.5) && s[6] === b));
    assert.ok(segs.some((s) => atY(s, 1.15) && s[6] === 16 + b));
  });
});

test("a turned room's outer walls get buckets facing exactly their own way (#1189)", () => {
  // a 6 × 7 m room turned by 30° beside an axis-aligned one
  const c = Math.cos(Math.PI / 6);
  const s = Math.sin(Math.PI / 6);
  const turned: Room = { ...rect("g", 0, 0, 1, 1), points: ([[0, 0], [6, 0], [6, 7], [0, 7]] as Vec2[]).map(([x, z]) => [20 + x * c - z * s, x * s + z * c] as Vec2) };
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), turned]), EXT, INT);
  const normals = geo.buckets.filter((b): b is Vec2 => !!b);
  assert.equal(normals.length, 8);
  for (const [x, z] of normals) {
    // every normal is a multiple of 30° (0°, 90° … for the house, 30°, 120° … for the turned room)
    const deg = (((Math.atan2(z, x) * 180) / Math.PI) % 30 + 30) % 30;
    assert.ok(deg < 1e-6 || deg > 30 - 1e-6, `normal at ${(Math.atan2(z, x) * 180) / Math.PI}°`);
  }
});

test("more wall directions than buckets: the closest are merged, at most 16 buckets (#1189)", () => {
  const ring: Vec2[] = Array.from({ length: 24 }, (_, i) => [5 * Math.cos((i / 24) * 2 * Math.PI), 5 * Math.sin((i / 24) * 2 * Math.PI)]);
  const geo = buildFloorGeometry(floorWith([{ ...rect("r", 0, 0, 1, 1), points: ring }]), EXT, INT);
  assert.ok(geo.buckets.length <= 16);
  assert.equal(facingGroups([{ out: [1, 0], len: 2 }, { out: [Math.cos(0.01), Math.sin(0.01)], len: 2 }, { out: [0, 1], len: 1 }], 15).normals.length, 2);
  assert.equal(facingGroups(Array.from({ length: 24 }, (_, i) => ({ out: [Math.cos(i / 4), Math.sin(i / 4)] as Vec2, len: 1 })), 15).normals.length, 15);
});

test("a door leaves the base line and the wall shadow out of the doorway", () => {
  const plain = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3)]), EXT, INT);
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3)], [opening("door", "a", 0, 2, 0.9)]), EXT, INT);
  const base = (g: BufferGeometry) => segments(g).filter((s) => atY(s, 0.004)).reduce((sum, s) => sum + length(s), 0);
  near(base(plain.lines) - base(geo.lines), 2 * 0.9, 1e-6);
  near(area(plain.shadow) - area(geo.shadow), 0.9 * 0.42, 1e-6);
  const [info] = geo.openings;
  near(info.width, 0.9);
  near(info.start[0], 1.55);
  // the room lies at z > 0 of edge 0
  near(info.toRoom[1], 1);
  near(info.faceRoom, 0);
  near(info.faceOut, EXT);
});

test("the slab under a doorway stays below the floor, so no wall face lies on it (#290)", () => {
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)], [opening("door", "a", 1, 1.5, 0.9)]), EXT, INT);
  const p = geo.walls.getAttribute("position");
  for (let i = 0; i < p.count; i += 3) {
    const flat = Math.abs(p.getY(i) - p.getY(i + 1)) < 1e-9 && Math.abs(p.getY(i) - p.getY(i + 2)) < 1e-9;
    assert.ok(!(flat && Math.abs(p.getY(i)) < 0.005), `wall face at floor level near ${p.getX(i)}, ${p.getZ(i)}`);
  }
});

test("a window above the cut height keeps the cut line; one across it interrupts it", () => {
  const cutLength = (g: BufferGeometry) => segments(g).filter((s) => atY(s, 1.15) && s[6] >= 16 && !vertical(s)).reduce((sum, s) => sum + length(s), 0);
  const plain = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3)]), EXT, INT);
  const win = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3)], [opening("window", "a", 0, 2, 1.2)]), EXT, INT);
  // the window (0.9–2.2 m) crosses the cut: both faces lose 1.2 m, the jambs add four short edges across the wall
  near(cutLength(plain.lines) - cutLength(win.lines), 2 * 1.2 - 2 * EXT, 1e-6);
});

test("stairs cut a hole into the floor above", () => {
  const stair: Furniture = { id: "s", type: "stairs", x: 2, z: 1.5, rotation: 0, w: 1, d: 2, h: 2.75, variant: null };
  const lower = floorWith([rect("a", 0, 0, 4, 3)], [], [stair]);
  const upper = { ...floorWith([rect("b", 0, 0, 4, 3)]), id: "u", elevation: 2.75 };
  const holes = stairHoles([lower, upper], upper);
  assert.equal(holes.length, 1);
  const geo = buildFloorGeometry(upper, EXT, INT, holes);
  // the opening is cut 3 mm in from its outline
  near(area(geo.floor), 12 - 0.994 * 1.994, 1e-6);
  assert.deepEqual(stairHoles([lower, upper], lower), []);
});

test("a U-stair reaching the floor above cuts its opening there, like the straight stair", () => {
  const stair: Furniture = { id: "u", type: "stairs_u", x: 2, z: 1.5, rotation: 0, w: 2.1, d: 2.7, h: 2.75, variant: null };
  const lower = floorWith([rect("a", 0, 0, 5, 4)], [], [stair]);
  const upper = { ...floorWith([rect("b", 0, 0, 5, 4)]), id: "u", elevation: 2.75 };
  const holes = stairHoles([lower, upper], upper);
  assert.equal(holes.length, 1);
  near(Math.abs(area2(holes[0])), 2.1 * 2.7, 1e-6);
  // a U-stair that ends well below the next floor (a split level) cuts nothing
  const short = floorWith([rect("a", 0, 0, 5, 4)], [], [{ ...stair, h: 1.4 }]);
  assert.deepEqual(stairHoles([short, upper], upper), []);
});

test("a U-stair with an even number of risers: the opening ends at the top tread of the shorter second flight (#742)", () => {
  // 2.52 m: 14 risers, 7 treads up to the landing, 6 back – the second flight stops a tread short of the front
  const stair: Furniture = { id: "u", type: "stairs_u", x: 2, z: 1.5, rotation: 0, w: 2.1, d: 2.7, h: 2.52, variant: null };
  const lower = floorWith([rect("a", 0, 0, 5, 4)], [], [stair]);
  const upper = { ...floorWith([rect("b", 0, 0, 5, 4)]), id: "u", elevation: 2.52 };
  const holes = stairHoles([lower, upper], upper);
  assert.equal(holes.length, 1);
  const { fw, run } = stairsULayout(2.1, 2.7, 2.52);
  near(Math.abs(area2(holes[0])), 2.1 * 2.7 - fw * run, 1e-6);
  // the strip kept lies at the front (z = 2.85) on the second flight's side (x > 2); mirrored it is on the other side
  const keptInside = (x: number, z: number, mirror: boolean) => {
    const h = stairHoles([floorWith([rect("a", 0, 0, 5, 4)], [], [{ ...stair, mirror }]), upper], upper)[0];
    return pointInPolygon([x, z], h);
  };
  assert.equal(keptInside(2.8, 2.8, false), false);
  assert.equal(keptInside(1.2, 2.8, false), true);
  assert.equal(keptInside(1.2, 2.8, true), false);
  assert.equal(keptInside(2.8, 2.8, true), true);
});

function area2(poly: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

test("clipping a wall footprint along its axis", () => {
  const poly: [number, number][] = [
    [0, 0],
    [4, 0],
    [4, 0.2],
    [0, 0.2],
  ];
  const piece = clipAlong(poly, [0, 0], [1, 0], 1, 2.5);
  const xs = piece.map((p) => p[0]);
  near(Math.min(...xs), 1);
  near(Math.max(...xs), 2.5);
});

test("a stairwell opening cuts a hole into its own floor; stairs below reaching up do too", () => {
  const upper = floorWith([rect("a", 0, 0, 6, 4)]);
  upper.elevation = 3;
  upper.furniture.push({ id: "w", type: "stairwell", x: 3, z: 2, rotation: 0, w: 1, d: 2, h: 0.02, variant: null });
  const lower = floorWith([rect("b", 0, 0, 6, 4)]);
  lower.furniture.push({ id: "s", type: "stairs", x: 1, z: 2, rotation: 0, w: 1, d: 2.5, h: 3, variant: null });
  const holes = stairHoles([lower, upper], upper);
  assert.equal(holes.length, 2);
  // the floor loses the area of both holes
  const solid = area(buildFloorGeometry(upper, EXT, INT).floor);
  const cut = area(buildFloorGeometry(upper, EXT, INT, holes).floor);
  assert.ok(solid - cut > 4.4 && solid - cut < 4.6, `${solid - cut}`);
});

test("a stairwell joined with the stairs' own hole is cut even where the two reach past the room (#375)", () => {
  // two rooms upstairs; the stairwell lies in the first, the tall stairs below reach a little into the second
  const upper = floorWith([rect("a", 0, 0, 6, 4.5), rect("b", 0, 4.5, 6, 8)]);
  upper.elevation = 2.75;
  upper.furniture.push({ id: "w", type: "stairwell", x: 3, z: 3.65, rotation: 0, w: 2, d: 1, h: 0.005, variant: null });
  const lower = floorWith([rect("c", 0, 0, 6, 8)]);
  lower.furniture.push({ id: "s", type: "stairs", x: 3, z: 4.2, rotation: 0, w: 2, d: 1.95, h: 3.5, variant: null });
  const solid = area(buildFloorGeometry(upper, EXT, INT).floor);
  const cut = area(buildFloorGeometry(upper, EXT, INT, stairHoleParts([lower, upper], upper)).floor);
  // the union of both openings: x 2–4, z 3.15–5.175 (2 × 2.025 m), minus the 3 mm inset
  assert.ok(solid - cut > 3.9 && solid - cut < 4.06, `${solid - cut}`);
});

test("an opening reaching a few centimetres past the room line is still cut, the part inside the room (#813)", () => {
  // the split-level stair room of #813: narrow, with a point on its left edge; the cellar stairs below reach 2.5 cm
  // past that edge (into the wall), across the point
  const room: Room = { ...rect("r", 0, 0, 1, 1), points: [[1.6, -0.15], [2.74, -0.15], [2.74, 3.5], [1.6, 3.5], [1.6, 1.25]] };
  const upper = floorWith([room]);
  upper.elevation = -1.4;
  const lower = floorWith([rect("k", -2, -0.14, 2.74, 3.5)]);
  lower.elevation = -2.5;
  lower.furniture.push({ id: "s", type: "stairs", x: 2.14, z: 1.55, rotation: 0, w: 1.13, d: 1.8, h: 1.4, variant: null });
  const solid = area(buildFloorGeometry(upper, EXT, INT).floor);
  const cut = area(buildFloorGeometry(upper, EXT, INT, stairHoleParts([lower, upper], upper)).floor);
  // the part inside the room: x 1.6–2.705, z 0.65–2.45 (1.105 × 1.8 m), minus the 3 mm inset
  assert.ok(solid - cut > 1.95 && solid - cut < 1.99, `${solid - cut}`);
  // a stairwell opening snapped 2 cm past the edge on the other side as well
  upper.furniture.push({ id: "w", type: "stairwell", x: 2.17, z: 1.55, rotation: 0, w: 1.18, d: 1.8, h: 0.02, variant: null });
  const both = area(buildFloorGeometry(upper, EXT, INT, stairHoleParts([upper], upper)).floor);
  assert.ok(solid - both > 1.98 && solid - both < 2.06, `${solid - both}`);
});

test("a sloping wall: its top runs from the height at its start to the one at its end (D569)", () => {
  // edge 0 of the room runs from (0,0) to (4,0): 1.0 m high at the start, 2.5 m at the end
  const room = { ...rect("r", 0, 0, 4, 3), wall_slopes: [[1.0, 2.5] as [number, number], null, null, null] };
  const floor = { ...floorWith([room]), height: 2.5 };
  const pos = buildFloorGeometry(floor, EXT, INT).walls.getAttribute("position");
  // the highest point of the wall's solid near each end of the edge (z < 0.05: the wall on edge 0)
  const top = (x0: number, x1: number) => {
    let hi = -Infinity;
    for (let i = 0; i < pos.count; i++) if (pos.getZ(i) < 0.05 && pos.getZ(i) > -0.5 && pos.getX(i) >= x0 && pos.getX(i) <= x1) hi = Math.max(hi, pos.getY(i));
    return hi;
  };
  assert.ok(top(0.05, 0.4) < 1.2, `start ${top(0.05, 0.4)}`);
  assert.ok(top(3.6, 3.95) > 2.2, `end ${top(3.6, 3.95)}`);
  // a window near the low end stays below the top
  const win = { ...opening("window", "r", 0, 0.8, 0.6), sill: 0.3, height: 1.5 };
  const geo = buildFloorGeometry({ ...floor, openings: [win] }, EXT, INT);
  // centred 0.8 m along the wall it starts at 0.5 m, where the top is 1.0 + 1.5 × 0.5 / 4 ≈ 1.19 m: it ends just below
  const info = geo.openings.find((o) => o.opening.id === win.id);
  assert.ok(info && info.top < 1.19 && info.top > 1.1, `window top ${info?.top}`);
});

test("a free wall slopes like a room edge: from the height at end a to the one at end b (#834)", () => {
  const room = rect("r", 0, 0, 6, 4);
  const plain = { id: "fw", a: [1, 2] as Vec2, b: [5, 2] as Vec2, thickness: 0.1 };
  // its top near each end, on the free wall alone (z around 2, inside the room)
  const top = (floor: Floor, x0: number, x1: number) => {
    const pos = buildFloorGeometry(floor, EXT, INT).walls.getAttribute("position");
    let hi = -Infinity;
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getZ(i) - 2) < 0.06 && pos.getX(i) >= x0 && pos.getX(i) <= x1) hi = Math.max(hi, pos.getY(i));
    return hi;
  };
  // without a slope it stands at its height, as before
  const flat = { ...floorWith([room]), height: 2.5, walls: [{ ...plain, height: 1.2 }] };
  near(top(flat, 0.9, 1.1), 1.2, 0.01);
  near(top(flat, 4.9, 5.1), 1.2, 0.01);
  // with one it falls from 2.4 m at a to 0.6 m at b (and the plain height no longer counts)
  const sloped = { ...flat, walls: [{ ...plain, height: 1.2, slope: [2.4, 0.6] as [number, number] }] };
  near(top(sloped, 0.95, 1.05), 2.4, 0.05);
  near(top(sloped, 4.95, 5.05), 0.6, 0.05);
  const w = generateWalls([room], { exterior: EXT, interior: INT }, sloped.walls).walls.find((x) => x.free === "fw")!;
  assert.deepEqual(w.slope, { p: [1, 2], q: [5, 2], h0: 2.4, h1: 0.6 });
  assert.equal(wallHeight(w, 2.5), 2.4);
});

test("a sloping wall crossing the cut height keeps its full face: no notch where it crosses (#821)", () => {
  // 1.45 m down to 0.05 m over 4 m, the cut at 1.1 m: the slope crosses it 1 m from the start
  const room = { ...rect("r", 0, 0, 4, 3), wall_slopes: [[1.45, 0.05] as [number, number], null, null, null] };
  const floor = { ...floorWith([room]), height: 2.5, cut_height: 1.1 };
  const pos = buildFloorGeometry(floor, EXT, INT).walls.getAttribute("position");
  // the triangles of the wall's outer face (in the plane z = -EXT), seen from the front
  const tris: number[][] = [];
  for (let i = 0; i < pos.count; i += 3) {
    if ([0, 1, 2].some((k) => Math.abs(pos.getZ(i + k) + EXT) > 1e-6)) continue;
    tris.push([0, 1, 2].flatMap((k) => [pos.getX(i + k), pos.getY(i + k)]));
  }
  const inside = (x: number, y: number) =>
    tris.some(([ax, ay, bx, by, cx, cy]) => {
      const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
      const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
      const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
      return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    });
  for (let x = 0.1; x < 3.9; x += 0.01) {
    const top = 1.45 + (0.05 - 1.45) * (x / 4);
    // just below the slope the face is there, just above it nothing
    assert.ok(inside(x, top - 0.005), `no face below the slope at x ${x.toFixed(2)}`);
    assert.ok(!inside(x, top + 0.005), `face above the slope at x ${x.toFixed(2)}`);
  }
});

test("where a tall wall meets a lower one, its top edge runs across the joint and comes down to the lower top (#417)", () => {
  // two rooms in a row, the right one with low walls (1.2 m) on its three free sides
  const low = { ...rect("b", 4, 0, 7, 3), wall_heights: [1.2, 1.2, 1.2, null] };
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), low]), EXT, INT);
  const segs = segments(geo.lines);
  const H = newFloor("f", "Floor", 0).height;
  // the tall wall's free end above the outer joint at x = 4: a top edge across the wall thickness …
  const across = segs.filter((s) => atY(s, H) && Math.abs(s[0] - 4) < 1e-6 && Math.abs(s[3] - 4) < 1e-6 && Math.abs(Math.min(s[2], s[5]) + EXT) < 1e-6);
  assert.ok(across.length >= 1, "top edge across the joint");
  // … and a vertical edge from the low wall's top up to the tall wall's top on the outer face
  const step = segs.filter((s) => vertical(s) && Math.abs(s[0] - 4) < 1e-6 && Math.abs(s[2] + EXT) < 1e-6 && Math.min(s[1], s[4]) > 0.5);
  near(Math.max(...step.map((s) => Math.max(s[1], s[4]))), H);
  near(Math.min(...step.map((s) => Math.min(s[1], s[4]))), 1.2);
  // equal heights keep no extra lines at a joint
  const flat = segments(buildFloorGeometry(floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)]), EXT, INT).lines);
  assert.equal(flat.filter((s) => vertical(s) && Math.abs(s[0] - 4) < 1e-6 && Math.abs(s[2] + EXT) < 1e-6).length, 0);
});

test("a window across a transition without a wall cuts both outer walls, framed only at its own ends (#624)", () => {
  const cutLength = (g: BufferGeometry) => segments(g).filter((s) => atY(s, 1.15) && s[6] >= 16 && !vertical(s)).reduce((sum, s) => sum + length(s), 0);
  const a = rect("a", 0, 0, 4, 3);
  const b = { ...rect("b", 4, 0, 7, 3), wall_heights: [null, null, null, 0] };
  const plain = buildFloorGeometry(floorWith([a, b]), EXT, INT);
  // 1.2 m wide, centred 0.2 m before the transition at x = 4: 0.4 m of it lies in b's wall
  const win = buildFloorGeometry(floorWith([a, b], [opening("window", "a", 0, 3.8, 1.2)]), EXT, INT);
  near(cutLength(plain.lines) - cutLength(win.lines), 2 * 1.2 - 2 * EXT, 1e-6);
  // no jamb lines at the transition
  const segs = segments(win.lines);
  assert.ok(!segs.some((s) => vertical(s) && Math.abs(s[0] - 4) < 1e-6 && s[1] > 0.5 && s[4] > 0.5));
  // its far jambs stand in b's wall, 0.4 m past the transition
  const jambs = segs.filter((s) => vertical(s) && s[1] > 0.8 && s[4] > 0.8 && s[0] > 2 && s[0] < 6);
  near(Math.max(...jambs.map((s) => s[0])), 4.4, 1e-5);
  near(Math.min(...jambs.map((s) => s[0])), 3.2, 1e-5);
});

test("a pack L-stair opens the floor above only where it stands, not in the empty corner of its box (#1073)", () => {
  // first flight along the right half, the second along the back, the front left corner empty
  const box = (x: number, z: number, w: number, d: number) => ({ shape: "box" as const, x, z, w, d, y: 0, h: 0.5, color: "wood" });
  const item = { id: "l", name: { en: "L" }, size: [2, 2, 3], hole: true, parts: [box(0.25, 0.15, 0.5, 0.7), box(0, -0.35, 1, 0.3)] } as unknown as PackItem;
  const stair = { id: "s", type: "pack:l", x: 0, z: 0, w: 2, d: 2, h: 3, rotation: 0 } as unknown as Furniture;
  const inside = (p: Vec2, holes: Vec2[][]) => holes.some((ring) => pointInPolygon(p, ring));
  const holes = packStairHole(stair, item);
  assert.ok(inside([0.5, 0.5], holes), "the first flight is open");
  assert.ok(inside([-0.5, -0.7], holes), "the second flight is open");
  assert.ok(!inside([-0.5, 0.5], holes), "the empty corner keeps its floor");
  // mirrored, the empty corner is on the other side
  const mirrored = packStairHole({ ...stair, mirror: true }, item);
  assert.ok(inside([-0.5, 0.5], mirrored) && !inside([0.5, 0.5], mirrored));
  // turned a quarter: the corner turns with it
  const turned = packStairHole({ ...stair, rotation: 90 }, item);
  assert.ok(!inside([-0.5, -0.5], turned) && inside([0.5, 0.5], turned));
});

test("a free wall's own colour shows on both its sides in the homely styles, in a room and outside (#1101)", () => {
  setNaturalPalette(true);
  try {
    const reds = (color: string | null) => {
      const walls = [
        { id: "inside", a: [4, 0.5] as Vec2, b: [4, 2.5] as Vec2, thickness: 0.1, height: 1.2, color },
        { id: "outside", a: [10, 0] as Vec2, b: [12, 0] as Vec2, thickness: null, height: null, color },
      ];
      const g = buildFloorGeometry({ ...floorWith([rect("a", 0, 0, 8, 3)]), walls }, EXT, INT).walls;
      const pos = g.getAttribute("position");
      const col = g.getAttribute("color");
      // triangles of each wall's two long faces, told by their middle
      const red = { inside: 0, outside: 0, other: 0 };
      for (let i = 0; i < pos.count; i += 3) {
        const m = [0, 1, 2].reduce((s, k) => [s[0] + pos.getX(i + k) / 3, s[1] + pos.getY(i + k) / 3, s[2] + pos.getZ(i + k) / 3], [0, 0, 0]);
        if (m[1] < 0.1) continue;
        const isRed = col.getX(i) > 0.3 && col.getY(i) < 0.05 && col.getZ(i) < 0.05;
        const which = Math.abs(m[0] - 4) < 0.1 && m[2] > 0.45 && m[2] < 2.55 ? "inside" : m[0] > 9.95 && m[0] < 12.05 && Math.abs(m[2]) < 0.1 ? "outside" : "other";
        if (isRed) red[which]++;
      }
      return red;
    };
    const plain = reds(null);
    assert.deepEqual(plain, { inside: 0, outside: 0, other: 0 });
    const own = reds("#ff0000");
    assert.ok(own.inside >= 4 && own.outside >= 4, JSON.stringify(own));
    // the room's own walls keep their colour
    assert.equal(own.other, 0);
  } finally {
    setNaturalPalette(false);
  }
});

test("a passage the whole length of a free wall leaves nothing standing at its ends (#1158)", () => {
  // a free wall 4 m long and 0.365 m thick, with a 2 m high passage over its full length
  const room = rect("r", 0, 0, 6, 6);
  const wall = { id: "fw", a: [1, 3] as Vec2, b: [5, 3] as Vec2, thickness: 0.365 };
  const pass: Opening = { ...opening("door", "r", 0, 2, 4), id: "p", wall: "fw", height: 2 };
  const floor = { ...floorWith([room], [pass]), walls: [wall] };
  const geo = buildFloorGeometry(floor, EXT, INT);
  const H = floor.height;
  // the wall's faces near its ends (x 1 and 5, z within the thickness): only the lintel above 2 m
  const pos = geo.walls.getAttribute("position");
  for (let i = 0; i < pos.count; i += 3) {
    const xs = [0, 1, 2].map((k) => pos.getX(i + k));
    const zs = [0, 1, 2].map((k) => pos.getZ(i + k));
    if (!zs.every((z) => Math.abs(z - 3) < 0.19) || !xs.every((x) => x > 0.9 && x < 5.1)) continue;
    // (the slab under the doorway stays below the floor, #290)
    if ([0, 1, 2].every((k) => pos.getY(i + k) <= 0)) continue;
    for (let k = 0; k < 3; k++) assert.ok(pos.getY(i + k) > 2 - 0.03, `wall face below the lintel at ${xs[k].toFixed(2)}, ${pos.getY(i + k).toFixed(2)}`);
  }
  // no lines in the passage at the wall's ends: no base or cut line across, no corner or jamb line below 2 m
  const segs = segments(geo.lines).filter((s) => [s[0], s[3]].every((x) => Math.abs(x - 1) < 1e-4 || Math.abs(x - 5) < 1e-4) && [s[2], s[5]].every((z) => Math.abs(z - 3) < 0.19));
  assert.ok(!segs.some((s) => Math.min(s[1], s[4]) < 2 - 0.03), "a line stands in the passage");
  // the lintel above keeps its corner lines up to the top
  assert.ok(segs.some((s) => vertical(s) && Math.abs(Math.max(s[1], s[4]) - H) < 1e-6), "the lintel's corner line");
});

test("a door across a transition leaves no plate across its doorway (#1158, #624)", () => {
  const a = rect("a", 0, 0, 4, 3);
  const b = { ...rect("b", 4, 0, 7, 3), wall_heights: [null, null, null, 0] };
  // a door 1 m wide from x = 3.3 to 4.3, across the transition at x = 4 in the front wall (z from -EXT to 0)
  const geo = buildFloorGeometry(floorWith([a, b], [opening("door", "a", 0, 3.8, 1)]), EXT, INT);
  const pos = geo.walls.getAttribute("position");
  for (let i = 0; i < pos.count; i += 3) {
    const v = [0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)]);
    const across = v.every((p) => Math.abs(p[0] - 4) < 1e-6 && p[2] < 1e-6) && Math.max(...v.map((p) => p[2])) - Math.min(...v.map((p) => p[2])) > 1e-6;
    assert.ok(!(across && Math.min(...v.map((p) => p[1])) < 1.9 && Math.max(...v.map((p) => p[1])) > 0.1), "a plate across the doorway at the transition");
  }
});

test("beside a window only the reveal is drawn: no wall face under the sill or over the lintel at its edge (#1182)", () => {
  // a room 6 × 4 m, a window in the front wall (z from -EXT to 0): centre 3 m, 1.2 m wide, sill 0.9 m, 1.3 m high
  const win: Opening = { ...opening("window", "a", 0, 3, 1.2), sill: 0.9, height: 1.3 };
  const geo = buildFloorGeometry(floorWith([rect("a", 0, 0, 6, 4)], [win]), EXT, INT);
  near(geo.openings[0].start[0], 2.4);
  const pos = geo.walls.getAttribute("position");
  let reveal = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const v = [0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)]);
    // a face across the wall at the window's edge x = 2.4
    if (!v.every((p) => Math.abs(p[0] - 2.4) < 1e-6 && p[2] < 1e-6 && p[2] > -EXT - 1e-6)) continue;
    for (const p of v) assert.ok(p[1] > 0.9 - 1e-6 && p[1] < 2.2 + 1e-6, `wall face at the window's edge at y ${p[1].toFixed(3)}`);
    // the face's area in the y/z plane
    reveal += Math.abs((v[1][1] - v[0][1]) * (v[2][2] - v[0][2]) - (v[2][1] - v[0][1]) * (v[1][2] - v[0][2])) / 2;
  }
  // the reveal itself stays closed: 1.3 m high across the wall's thickness
  near(reveal, 1.3 * EXT, 1e-5);
});

test("an item that says what it cuts opens the floor above there: turned, mirrored and stretched with it", () => {
  // an L of two outlines in the item's own metres (2 × 3 m): the right half over its whole depth, the back strip
  const holes = [
    [[0, -1.5], [1, -1.5], [1, 1.5], [0, 1.5]],
    // (the other way round: the winding is put right)
    [[-1, -1.5], [-1, -0.5], [0, -0.5], [0, -1.5]],
  ] as [number, number][][];
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const item = { id: "s", name: { en: "S" }, size: [2, 3, 2.8], hole: true, holes, parts: [part] } as unknown as PackItem;
  const stair = { id: "s", type: "pack:plan:s", x: 10, z: 20, w: 2, d: 3, h: 2.8, rotation: 0 } as unknown as Furniture;
  const inside = (p: Vec2, rings: Vec2[][]) => rings.some((ring) => pointInPolygon(p, ring));
  const signed = (r: Vec2[]) => r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;
  const check = (f: Furniture, open: Vec2[], closed: Vec2[], total: number) => {
    const rings = packStairHole(f, item);
    assert.equal(rings.length, 2);
    for (const p of open) assert.ok(inside(p, rings), `${p} is open (rotation ${f.rotation}, mirror ${!!f.mirror})`);
    for (const p of closed) assert.ok(!inside(p, rings), `${p} keeps its floor (rotation ${f.rotation}, mirror ${!!f.mirror})`);
    // every outline the same way round, and nothing lost or added
    for (const r of rings) assert.ok(signed(r) > 0);
    near(rings.reduce((a, r) => a + signed(r), 0), total, 1e-9);
  };
  // as it stands: not the whole box (the front left stays), unlike the parts' footprint
  check(stair, [[10.5, 21], [10.5, 18.8], [9.5, 19]], [[9.5, 20.5], [9.5, 21.4], [11.1, 20]], 4);
  // a quarter turn: the item's right (+x) points down the plan (+z), its back (-z) to the right (+x)
  check({ ...stair, rotation: 90 }, [[9, 20.5], [11.2, 20.5], [11, 19.5]], [[9.5, 19.5], [8.6, 19.5], [10, 21.1]], 4);
  // a half turn
  check({ ...stair, rotation: 180 }, [[9.5, 19], [9.5, 21.2], [10.5, 21]], [[10.5, 19.5], [10.5, 18.6], [8.9, 20]], 4);
  // mirrored: left and right swap, front and back stay
  check({ ...stair, mirror: true }, [[9.5, 21], [9.5, 18.8], [10.5, 19]], [[10.5, 20.5], [10.5, 21.4], [8.9, 20]], 4);
  // mirrored and turned a quarter: mirrored first, then turned (as the parts are drawn)
  check({ ...stair, mirror: true, rotation: 90 }, [[9, 19.5], [11.2, 19.5], [11, 20.5]], [[9.5, 20.5], [8.6, 20.5], [10, 18.9]], 4);
  // made 3 m wide and 4.5 m deep: the outlines stretch with the parts
  check({ ...stair, w: 3, d: 4.5 }, [[11.4, 22.1], [10.1, 17.8], [8.6, 18]], [[9.9, 19.3], [8.6, 19.3], [11.6, 20]], 4 * 1.5 * 1.5);
});

test("touching outlines of such an item become one opening in the floor above, cut out of its floor", () => {
  const holes = [
    [[0, -1.5], [1, -1.5], [1, 1.5], [0, 1.5]],
    [[-1, -1.5], [0, -1.5], [0, -0.5], [-1, -0.5]],
  ] as [number, number][][];
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const item = { id: "cut", name: { en: "S" }, size: [2, 3, 2.75], hole: true, holes, parts: [part] } as unknown as PackItem;
  setPlanItems("test", { cut: item });
  try {
    const stair = { id: "s", type: "pack:plan:cut", x: 3, z: 3, w: 2, d: 3, h: 2.75, rotation: 90, variant: null } as unknown as Furniture;
    const lower = { ...floorWith([rect("a", 0, 0, 6, 6)], [], [stair]), id: "eg" };
    const upper = { ...floorWith([rect("b", 0, 0, 6, 6)]), id: "og", elevation: 2.75 };
    const merged = stairHoles([lower, upper], upper);
    assert.equal(merged.length, 1, "one outline");
    // an L (six corners; a corner of one outline on the other's edge may stay as a point on the straight line)
    assert.ok(merged[0].length >= 6 && merged[0].length <= 7);
    const whole = area(buildFloorGeometry(upper, EXT, INT).floor);
    const cut = area(buildFloorGeometry(upper, EXT, INT, stairHoleParts([lower, upper], upper)).floor);
    // 3 m² + 1 m², minus the 3 mm inset along its 10 m of edge
    near(whole - cut, 3.97, 1e-3);
    // a stair that does not reach the floor above cuts nothing
    assert.deepEqual(stairHoles([{ ...lower, furniture: [{ ...stair, h: 1.2 }] }, upper], upper), []);
  } finally {
    setPlanItems("test", null);
  }
});

test("the map's ground gives the same vertices in the neon and the homely look, drawn only in the homely one (#1372)", () => {
  // a zoom style pairs both builds by vertex count: a ground in the homely build alone left walls and furniture neon
  const around: PlacedSurroundings = {
    buildings: [{ p: [[20, 0], [26, 0], [26, 6], [20, 6]], h: 6 }],
    ways: [],
    areas: [],
    trees: [],
    flat: false,
    roofs: false,
    y: 0,
    ground: { outer: [[-40, -40], [40, -40], [40, 40], [-40, 40]], holes: [] },
  };
  const floor = floorWith([rect("a", 0, 0, 6, 4)]);
  const walls = (natural: boolean) => {
    setNaturalPalette(natural);
    try {
      return buildFloorGeometry(floor, EXT, INT, [], [], undefined, around).walls;
    } finally {
      setNaturalPalette(false);
    }
  };
  const neon = walls(false);
  const homely = walls(true);
  assert.equal(neon.getAttribute("position").count, homely.getAttribute("position").count);
  // the neon look draws no ground: every triangle at the ground's height (the lowest of all) has no area
  const area = (g: BufferGeometry) => {
    const p = g.getAttribute("position");
    let y = Infinity;
    for (let i = 0; i < p.count; i++) y = Math.min(y, p.getY(i));
    let sum = 0;
    for (let i = 0; i < p.count; i += 3) {
      if (Math.abs(p.getY(i) - y) > 1e-6 || Math.abs(p.getY(i + 1) - y) > 1e-6 || Math.abs(p.getY(i + 2) - y) > 1e-6) continue;
      const ux = p.getX(i + 1) - p.getX(i), uz = p.getZ(i + 1) - p.getZ(i), vx = p.getX(i + 2) - p.getX(i), vz = p.getZ(i + 2) - p.getZ(i);
      sum += Math.abs(ux * vz - uz * vx) / 2;
    }
    return sum;
  };
  assert.equal(area(neon), 0);
  near(area(homely), 80 * 80, 1e-3);
});

test("a lid covers the rooms just under their walls' top, facing up", () => {
  const rooms = [
    { id: "a", name: "A", area_id: null, points: [[0, 0], [4, 0], [4, 3], [0, 3]], floor_material: "wood" },
    // drawn the other way round: the lid still faces up
    { id: "b", name: "B", area_id: null, points: [[4, 0], [4, 3], [7, 3], [7, 0]], floor_material: "wood" },
    { id: "c", name: "unfinished", area_id: null, points: [[0, 0], [1, 1]], floor_material: "wood" },
  ] as Room[];
  const p = buildLid(rooms, 2.5).getAttribute("position");
  assert.equal(p.count, 12); // two triangles per rectangle, none for the unfinished room
  for (let t = 0; t < p.count; t += 3) {
    const [ax, az, bx, bz, cx, cz] = [p.getX(t), p.getZ(t), p.getX(t + 1), p.getZ(t + 1), p.getX(t + 2), p.getZ(t + 2)];
    // (b - a) x (c - a), its y: positive when the face looks up
    assert.ok((bz - az) * (cx - ax) - (bx - ax) * (cz - az) > 0);
    for (const i of [t, t + 1, t + 2]) assert.ok(Math.abs(p.getY(i) - 2.49) < 1e-6);
  }
});

test("decoration: its lid stays open where the floor above is (stairs reaching up through it)", () => {
  const room = rect("r", 0, 0, 4, 4);
  const hole: Vec2[] = [[1, 1], [2, 1], [2, 3], [1, 3]];
  // twice the triangles' areas: the room without the stair's opening
  const area = (geo: ReturnType<typeof buildLid>) => {
    const p = geo.getAttribute("position");
    let sum = 0;
    for (let t = 0; t < p.count; t += 3) sum += Math.abs((p.getZ(t + 1) - p.getZ(t)) * (p.getX(t + 2) - p.getX(t)) - (p.getX(t + 1) - p.getX(t)) * (p.getZ(t + 2) - p.getZ(t)));
    return sum / 2;
  };
  assert.ok(Math.abs(area(buildLid([room], 2.5)) - 16) < 1e-6);
  assert.ok(Math.abs(area(buildLid([room], 2.5, [hole])) - 14) < 0.05);
  // an opening beside the room leaves it whole
  assert.ok(Math.abs(area(buildLid([room], 2.5, [hole.map(([x, z]) => [x + 10, z] as Vec2)])) - 16) < 1e-6);
});

test("decoration: walls touching only its rooms, their lines and its furniture are of fold kind 5; a shared wall is not", () => {
  const DECOR = 80;
  const table: Furniture = { id: "t", type: "table", x: 5.5, z: 1.5, rotation: 0, w: 1, d: 1, h: 0.75, variant: null };
  // "a" is one's own flat, "b" the neighbour's beside it (sharing the wall at x = 4)
  const floor = floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)], [opening("window", "b", 1, 1, 1)], [table]);
  const plain = buildFloorGeometry(floor, EXT, INT);
  const geo = buildFloorGeometry(floor, EXT, INT, [], [], undefined, null, undefined, new Set(["b"]));
  // without decoration nothing is of its kind
  assert.ok(!Array.from(plain.walls.getAttribute("fold").array).includes(DECOR));
  // the solids: every wall triangle west of the shared wall's axis is one's own, every one east of it decoration
  const p = geo.walls.getAttribute("position");
  const fold = geo.walls.getAttribute("fold");
  const table0 = geo.furnitureTris.find((t) => t.id === "t")!;
  for (let v = 0; v < p.count; v++) {
    const x = p.getX(v);
    const inTable = v >= table0.start * 3 && v < table0.end * 3;
    if (inTable) assert.equal(fold.getX(v), DECOR, "the furniture in the neighbour's flat");
    else if (x < 3.9) assert.notEqual(fold.getX(v), DECOR, `own wall at x = ${x}`);
    else if (x > 4.1) assert.equal(fold.getX(v), DECOR, `the neighbour's wall at x = ${x}`);
  }
  // the shared wall (around x = 4, across the depth) stays one's own
  for (let v = 0; v < p.count; v++) if (Math.abs(p.getX(v) - 4) < 0.05 && p.getZ(v) > 0.5 && p.getZ(v) < 2.5) assert.notEqual(fold.getX(v), DECOR);
  // the window in its wall goes with it, and the decoration has no cut lines (its walls are never cut)
  assert.equal(geo.openings.find((o) => o.opening.room_id === "b")?.decor, true);
  const lines = segments(geo.lines);
  assert.ok(lines.some((s) => s[6] === DECOR));
  assert.ok(!lines.some((s) => s[6] === DECOR && Math.abs(s[1] - floor.cut_height) < 1e-6 && Math.abs(s[4] - floor.cut_height) < 1e-6));
});

test("a wall between one's own room and decoration faces like an outer wall, away from one's own room", () => {
  const shared = (g: ReturnType<typeof buildFloorGeometry>) => g.walls2d.findIndex((w) => Math.abs(w.a[0] - 4) < 1e-6 && Math.abs(w.b[0] - 4) < 1e-6);
  const floor = floorWith([rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)]);
  // without decoration it is an inner wall: no direction of its own
  const plain = buildFloorGeometry(floor, EXT, INT);
  assert.equal(plain.buckets[plain.wallBuckets[shared(plain)]], null);
  // the neighbour's flat east of it: it faces east; one's own room east of it: it faces west
  for (const [decor, x] of [["b", 1], ["a", -1]] as const) {
    const geo = buildFloorGeometry(floor, EXT, INT, [], [], undefined, null, undefined, new Set([decor]));
    const n = geo.buckets[geo.wallBuckets[shared(geo)]]!;
    near(n[0], x);
    near(n[1], 0);
  }
});
