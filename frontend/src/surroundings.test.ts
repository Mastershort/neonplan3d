import assert from "node:assert/strict";
import { test } from "node:test";
import type { Building, Surroundings, Vec2 } from "./model.ts";
import { emptyBuilding, newFloor } from "./model.ts";
import { buildingHeight, clipLine, fetchSurroundings, joinRings, overpassQuery, parseHeight, parseOverpass, simplify, SurroundError, toMetres, wayKind } from "./surround-fetch.ts";
import { placeUnderPlan } from "./surround-align.ts";
import { hiddenBuildings, homeBuilding, mapToPlan, ownUnderPlan, placedSurroundings, turnMap } from "./surroundings.ts";

const LAT = 48.137;
const LON = 11.575;
/** A point `e` metres east and `n` metres north of the origin, as OSM gives it. */
function ll(e: number, n: number) {
  const k = Math.PI / 180;
  return { lat: LAT + n / (6378137 * k), lon: LON + e / (6378137 * k * Math.cos(LAT * k)) };
}

function house(rooms: [number, number, number, number][], north = 0): Building {
  const b = emptyBuilding();
  b.settings.north = north;
  b.floors = [{ ...newFloor("eg", "EG", 0), rooms: rooms.map(([x0, z0, x1, z1], i) => ({ id: `r${i}`, name: `r${i}`, area_id: null, floor_material: "wood", points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as Vec2[] })) }];
  return b;
}

test("map metres: east and north of the origin, to the centimetre", () => {
  const p = ll(30, -12);
  const [e, n] = toMetres(LAT, LON, p.lat, p.lon);
  assert.ok(Math.abs(e - 30) < 0.02 && Math.abs(n + 12) < 0.02);
});

test("heights come from the height tag, the storeys, or the kind of building", () => {
  assert.equal(parseHeight("12"), 12);
  assert.equal(parseHeight("12,5 m"), 12.5);
  assert.ok(Math.abs(parseHeight("10'")! - 3.048) < 1e-9);
  assert.equal(parseHeight("tall"), null);
  assert.equal(buildingHeight({ building: "house", height: "8.5" }), 8.5);
  assert.equal(buildingHeight({ building: "house", "building:levels": "2" }), 7.5);
  assert.equal(buildingHeight({ building: "garage" }), 3);
  assert.equal(buildingHeight({ building: "apartments" }), 14);
  assert.equal(buildingHeight({ building: "yes" }), 7);
});

test("streets, paths, railways and streams get their kind and width; tunnels and plans are left out", () => {
  assert.deepEqual(wayKind({ highway: "residential" }), { k: "road", w: 6 });
  assert.deepEqual(wayKind({ highway: "footway" }), { k: "path", w: 1.8 });
  assert.deepEqual(wayKind({ highway: "primary", width: "12" }), { k: "road", w: 12 });
  // a plan stores at most 60 m: a wider river (or a width mapped in centimetres) must not stop the saving
  assert.deepEqual(wayKind({ highway: "residential", width: "120" }), { k: "road", w: 60 });
  assert.deepEqual(wayKind({ waterway: "river", width: "120" }), { k: "water", w: 60 });
  assert.deepEqual(wayKind({ railway: "rail" }), { k: "rail", w: 3 });
  assert.deepEqual(wayKind({ waterway: "stream" }), { k: "water", w: 2 });
  assert.equal(wayKind({ highway: "proposed" }), null);
  assert.equal(wayKind({ highway: "primary", tunnel: "yes" }), null);
  assert.equal(wayKind({ building: "yes" }), null);
});

test("simplifying keeps the corners and drops points on a straight line", () => {
  const out = simplify([[0, 0], [5, 0.02], [10, 0], [10, 10]]);
  assert.deepEqual(out, [[0, 0], [10, 0], [10, 10]]);
});

test("an Overpass answer becomes buildings, ways, areas and trees in map metres; far things stay out", () => {
  const ring = (pts: [number, number][]) => [...pts, pts[0]].map(([e, n]) => ll(e, n));
  const data = {
    elements: [
      { type: "way" as const, tags: { building: "house", "building:levels": "2" }, geometry: ring([[-5, -4], [5, -4], [5, 4], [-5, 4]]) },
      { type: "way" as const, tags: { building: "garage" }, geometry: ring([[20, 0], [26, 0], [26, 6], [20, 6]]) },
      { type: "relation" as const, tags: { building: "apartments" }, members: [{ type: "way", role: "outer", geometry: ring([[40, 40], [60, 40], [60, 60], [40, 60]]) }] },
      { type: "way" as const, tags: { building: "yes" }, geometry: ring([[900, 900], [910, 900], [910, 910]]) },
      { type: "way" as const, tags: { highway: "residential" }, geometry: [ll(-50, -15), ll(50, -15)] },
      { type: "way" as const, tags: { leisure: "park" }, geometry: ring([[-60, 20], [-30, 20], [-30, 50], [-60, 50]]) },
      { type: "node" as const, tags: { natural: "tree" }, ...ll(10, 10) },
      { type: "node" as const, tags: { natural: "tree" }, ...ll(800, 0) },
    ],
  };
  const s = parseOverpass(data as unknown as Parameters<typeof parseOverpass>[0], LAT, LON, 150);
  assert.equal(s.buildings.length, 3);
  assert.equal(s.buildings[0].p.length, 4, "the closing point is dropped");
  assert.equal(s.buildings[0].h, 7.5);
  assert.equal(s.buildings[2].h, 14);
  assert.deepEqual(s.ways.map((w) => w.k), ["road"]);
  assert.deepEqual(s.areas.map((a) => a.k), ["green"]);
  assert.equal(s.trees.length, 1);
});

const base = (buildings: Surroundings["buildings"]): Surroundings => ({ on: true, lat: LAT, lon: LON, at: 0, radius: 150, x: 0, z: 0, own: null, buildings, ways: [], areas: [], trees: [] });

test("the home's building is the one around the origin, else the nearest close by", () => {
  const s = base([
    { p: [[20, 20], [30, 20], [30, 30]], h: 7 },
    { p: [[-5, -5], [5, -5], [5, 5], [-5, 5]], h: 7 },
  ]);
  assert.equal(homeBuilding(s), 1);
  assert.equal(homeBuilding(base([{ p: [[8, 8], [12, 8], [12, 12], [8, 12]], h: 7 }])), 0);
  assert.equal(homeBuilding(base([{ p: [[80, 80], [90, 80], [90, 90]], h: 7 }])), null);
});

test("north up: a map point lands east = right, north = up of the origin's plan point", () => {
  assert.deepEqual(mapToPlan({ x: 10, z: 20 }, 0, [3, 4]), [13, 16]);
  const [x, z] = mapToPlan({ x: 0, z: 0 }, 90, [0, 5]);
  assert.ok(Math.abs(x - 5) < 1e-9 && Math.abs(z) < 1e-9, "north turned 90° clockwise points right");
});

test("a house standing at an angle on the map is turned onto the plan and lies on its rooms", () => {
  // the plan: 12 × 8 m, drawn square to the screen; on the map the house stands turned by 30°
  const b = house([[0, 0, 12, 8]]);
  const t = (30 * Math.PI) / 180;
  const rot = ([e, n]: Vec2): Vec2 => [e * Math.cos(t) - n * Math.sin(t), e * Math.sin(t) + n * Math.cos(t)];
  const footprint: Vec2[] = ([[-6, -4], [6, -4], [6, 4], [-6, 4]] as Vec2[]).map(rot).map(([e, n]) => [e + 2, n + 1]);
  const s = base([{ p: footprint, h: 7 }]);
  const own = homeBuilding(s);
  assert.equal(own, 0);
  const placed = placeUnderPlan(s, own, b);
  // the corners of the map's house land on the plan's corners
  const corners = footprint.map((p) => mapToPlan(placed, placed.north, p));
  for (const want of [[0, 0], [12, 0], [12, 8], [0, 8]] as Vec2[]) {
    assert.ok(corners.some(([x, z]) => Math.hypot(x - want[0], z - want[1]) < 0.05), `a corner at ${want} (got ${JSON.stringify(corners)})`);
  }
});

test("of the turns that fit, the one closest to the north set so far wins", () => {
  const sq: Vec2[] = [[-6, -4], [6, -4], [6, 4], [-6, 4]];
  const s = base([{ p: sq, h: 7 }]);
  assert.equal(placeUnderPlan(s, 0, house([[0, 0, 12, 8]], 0)).north, 0);
  assert.equal(placeUnderPlan(s, 0, house([[0, 0, 12, 8]], 170)).north, 180);
  // a north a little left of up is told as 0 … 360, like the north field
  const tilted: Vec2[] = sq.map(([e, n]) => {
    const t = (-10 * Math.PI) / 180;
    return [e * Math.cos(t) - n * Math.sin(t), e * Math.sin(t) + n * Math.cos(t)];
  });
  assert.equal(placeUnderPlan(base([{ p: tilted, h: 7 }]), 0, house([[0, 0, 12, 8]], 0)).north, 350);
});

test("a terrace: the own map building shown by hand stands beside the house, not through it", () => {
  // the map keeps the row of five houses (30 × 8 m) as one building; the plan is the middle one (6 × 8 m)
  const b = house([[12, 0, 18, 8]]);
  const s: Surroundings = { ...base([{ p: [[-15, -4], [15, -4], [15, 4], [-15, 4]], h: 7 }]), x: 15, z: 4, own: 0 };
  assert.equal(placedSurroundings({ ...b, settings: { ...b.settings, surroundings: s } })!.buildings.length, 0, "hidden unless shown");
  const shown = placedSurroundings({ ...b, settings: { ...b.settings, surroundings: { ...s, show: [0] } } })!.buildings;
  assert.equal(shown.length, 2, "the neighbours on the left and on the right");
  const ext = b.settings.wall_exterior ?? 0;
  const xs = shown.map((q) => [Math.min(...q.p.map((v) => v[0])), Math.max(...q.p.map((v) => v[0]))]).sort((p, q) => p[0] - q[0]);
  assert.ok(Math.abs(xs[0][0] - 0) < 1e-6 && Math.abs(xs[0][1] - (12 - ext)) < 1e-6);
  assert.ok(Math.abs(xs[1][0] - (18 + ext)) < 1e-6 && Math.abs(xs[1][1] - 30) < 1e-6);
  assert.ok(shown.every((q) => q.h === 7));
  // a detached house whose outline on the map is a little bigger than the plan leaves no slivers standing
  const lone = house([[0, 0, 12, 8]]);
  const big: Surroundings = { ...base([{ p: [[-6.6, -4.5], [6.6, -4.5], [6.6, 4.5], [-6.6, 4.5]], h: 7 }]), x: 6, z: 4, own: 0, show: [0] };
  assert.equal(placedSurroundings({ ...lone, settings: { ...lone.settings, surroundings: big } })!.buildings.length, 0);
});

test("the own building and buildings standing in the plan's rooms are not drawn", () => {
  const b = house([[0, 0, 12, 8]]);
  const s: Surroundings = {
    ...base([
      { p: [[-6, -4], [6, -4], [6, 4], [-6, 4]], h: 7 },
      { p: [[20, 0], [25, 0], [25, 5], [20, 5]], h: 3 },
      { p: [[4, -1], [5, -1], [5, 0], [4, 0]], h: 3 },
    ]),
    x: 6,
    z: 4,
    own: 0,
  };
  assert.deepEqual([...hiddenBuildings(s, b)].sort(), [0, 2]);
  const placed = placedSurroundings({ ...b, settings: { ...b.settings, surroundings: s } })!;
  assert.equal(placed.buildings.length, 1);
  assert.deepEqual(placed.buildings[0].p[0], [26, 4]);
  // on the ground floor's ground, unless shifted up or down (#1148)
  assert.equal(placed.y, 0);
  assert.equal(placedSurroundings({ ...b, settings: { ...b.settings, surroundings: { ...s, y: -1.2 } } })!.y, -1.2);
  assert.equal(placedSurroundings({ ...b, settings: { ...b.settings, surroundings: { ...s, on: false } } }), null);
  // by hand: one more hidden, one shown although it stands in a room; and the houses only as outlines
  const picked = { ...s, hide: [1], show: [2], flat: true };
  assert.deepEqual([...hiddenBuildings(picked, b)].sort(), [0, 1]);
  const flat = placedSurroundings({ ...b, settings: { ...b.settings, surroundings: picked } })!;
  assert.equal(flat.flat, true);
  assert.equal(flat.buildings.length, 1);
});

test("nothing drawn yet: the map's house is turned square to the screen with its corner at the plan's origin", () => {
  const b = house([], 0);
  b.floors[0].rooms = [];
  const t = (20 * Math.PI) / 180;
  const sq: Vec2[] = ([[-6, -4], [6, -4], [6, 4], [-6, 4]] as Vec2[]).map(([e, n]) => [e * Math.cos(t) - n * Math.sin(t) + 3, e * Math.sin(t) + n * Math.cos(t) - 2]);
  const placed = placeUnderPlan(base([{ p: sq, h: 7 }]), 0, b);
  assert.equal(placed.north, 20, "of the four square turns, the one closest to north up");
  const corners = sq.map((p) => mapToPlan(placed, placed.north, p));
  for (const want of [[0, 0], [12, 0], [12, 8], [0, 8]] as Vec2[]) assert.ok(corners.some(([x, z]) => Math.hypot(x - want[0], z - want[1]) < 0.05), `a corner at ${want} (got ${JSON.stringify(corners)})`);
});

test("a garage mapped as a building of its own turns the map the right way round and is hidden too", () => {
  // the plan: a house of two rooms, a garage beside it that reaches further up, a shed apart in the garden
  const b = house(
    [
      [0, 0, 5, 8],
      [5.2, 0, 10, 8],
      [10.5, -4, 14.5, 4.5],
      [11, -10, 14, -7.5],
    ],
    210,
  );
  // the map, as it really is: north 120°, the house and the garage with their walls, the origin in the house
  const truth = { north: 120, x: 5, z: 4 };
  const t = (truth.north * Math.PI) / 180;
  const toMap = ([x, z]: Vec2): Vec2 => {
    const dx = x - truth.x;
    const dz = z - truth.z;
    return [dx * Math.cos(t) + dz * Math.sin(t), dx * Math.sin(t) - dz * Math.cos(t)];
  };
  const box = (x0: number, z0: number, x1: number, z1: number): Vec2[] => ([[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as Vec2[]).map(toMap);
  const s = base([{ p: box(-0.3, -0.3, 10.3, 8.3), h: 7 }, { p: box(10.3, -4.3, 14.8, 4.8), h: 3 }, { p: box(30, 0, 40, 10), h: 7 }]);
  const own = homeBuilding(s);
  assert.equal(own, 0);
  const placed = placeUnderPlan(s, own, b);
  assert.equal(placed.north, 120, "not the turn closest to the old north (210°), the one where house and garage fit");
  assert.ok(Math.hypot(placed.x - truth.x, placed.z - truth.z) < 0.3, JSON.stringify(placed));
  const sur: Surroundings = { ...s, own, x: placed.x, z: placed.z };
  const moved = { ...b, settings: { ...b.settings, north: placed.north } };
  assert.deepEqual([...hiddenBuildings(sur, moved)].sort(), [0, 1], "the house and its garage, not the neighbour");
});

test("map buildings over a carport, a shed on a garden floor and a pergola are hidden, the neighbours stay (#1099)", () => {
  const b = house([[0, 0, 10, 8]]);
  // the garden on a floor of its own at ground level, with a shed as a room and a pergola
  b.floors.push({
    ...newFloor("garden", "Garden", 0),
    rooms: [{ id: "shed", name: "Shed", area_id: null, floor_material: "wood", points: [[-6, 12], [-3, 12], [-3, 15], [-6, 15]] as Vec2[] }],
    outdoor: [{ id: "p", type: "pergola", points: [[2, 12], [6, 12], [6, 15], [2, 15]] as Vec2[] }],
  });
  // a carport as an open roof section beside the house
  b.settings.roof = { ...b.settings.roof, sections: [{ id: "carport", x0: 11, z0: 0, x1: 14, z1: 5, shape: "pent", axis: "x", eave_a: 2.4, eave_b: 2.4, pitch_a: 4, pitch_b: 4, base: 2.4, open: true }] };
  // the map in plan coordinates (north up, origin at the plan's origin): house, carport, shed, pergola, a neighbour
  const box = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]];
  const s: Surroundings = {
    ...base([{ p: box(0, 0, 10, 8), h: 7 }, { p: box(11.2, 0.3, 13.8, 4.8), h: 3 }, { p: box(-6.2, 11.8, -2.8, 15.2), h: 3 }, { p: box(2.2, 12.2, 5.8, 14.8), h: 3 }, { p: box(20, 0, 30, 8), h: 7 }]),
    own: 0,
    x: 0,
    z: 0,
  };
  assert.deepEqual([...hiddenBuildings(s, b)].sort(), [0, 1, 2, 3]);
});

test("moved by hand off a neighbour taken as the own house: it shows again, the house under the plan is the own one (#1110)", () => {
  const b = house([[0, 0, 10, 8]]);
  // map metres (north up): a neighbour 25 m east of the home's location, the own house not mapped yet
  const box = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]];
  const s: Surroundings = { ...base([{ p: box(25, 0, 35, 8), h: 7 }, { p: box(-30, 0, -20, 8), h: 7 }]), own: 0, x: -25, z: 0 };
  assert.deepEqual([...hiddenBuildings(s, b)], [0], "first laid onto the neighbour");
  // moved back to where it belongs: no map house under the plan
  const back = { ...s, x: 0, z: 0 };
  assert.equal(ownUnderPlan(back, b), null);
  assert.deepEqual([...hiddenBuildings({ ...back, own: null }, b)], []);
  // moved onto the other house: that one is the own house now
  assert.equal(ownUnderPlan({ ...s, x: 30, z: 0 }, b), 1);
  // nothing drawn yet: the own house stays as it is
  const empty = house([]);
  empty.floors[0].rooms = [];
  assert.equal(ownUnderPlan(back, empty), undefined);
});

test("a busy server is asked again after a pause, then the answer is read", async () => {
  const answers = [new Response("busy", { status: 504 }), new Response(JSON.stringify({ elements: [{ type: "way", tags: { highway: "residential" }, geometry: [ll(-10, 0), ll(10, 0)] }] }), { status: 200 })];
  const pauses: number[] = [];
  const out = await fetchSurroundings(LAT, LON, 100, undefined, (async () => answers.shift()!) as typeof fetch, async (ms) => void pauses.push(ms));
  assert.equal(out.ways.length, 1);
  assert.deepEqual(pauses, [4000]);
});

test("no map server reached, or an empty map, is told apart", async () => {
  const fail = (async () => {
    throw new TypeError("network");
  }) as typeof fetch;
  await assert.rejects(fetchSurroundings(LAT, LON, 100, undefined, fail), (e: unknown) => e instanceof SurroundError && e.kind === "offline");
  const empty = (async () => new Response(JSON.stringify({ elements: [] }), { status: 200 })) as typeof fetch;
  await assert.rejects(fetchSurroundings(LAT, LON, 100, undefined, empty), (e: unknown) => e instanceof SurroundError && e.kind === "empty");
});

test("turning the map about the house keeps every map point at the same distance from the house's middle", () => {
  const s = { x: 3, z: -2 };
  const mid: Vec2 = [6, 4];
  const p: Vec2 = [10, 5];
  const before = mapToPlan(s, 20, p);
  const turned = turnMap(s, 20, 90, mid);
  assert.equal(turned.north, 110);
  const after = mapToPlan(turned, turned.north, p);
  assert.ok(Math.abs(Math.hypot(before[0] - mid[0], before[1] - mid[1]) - Math.hypot(after[0] - mid[0], after[1] - mid[1])) < 0.02);
  // a quarter turn clockwise: what lay to the right of the middle lies below it
  const right = turnMap({ x: 16, z: 4 }, 0, 90, mid);
  assert.ok(Math.abs(right.x - 6) < 0.01 && Math.abs(right.z - 14) < 0.01);
});

test("a stream reaching kilometres away is cut at the neighbourhood; a far field is cut at its square (#1121)", () => {
  const data = {
    elements: [
      { type: "way", tags: { waterway: "stream" }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.02 }] },
      { type: "way", tags: { landuse: "forest" }, geometry: [{ lat: -0.001, lon: -0.001 }, { lat: -0.001, lon: 0.03 }, { lat: 0.001, lon: 0.03 }, { lat: 0.001, lon: -0.001 }] },
    ],
  };
  const s = parseOverpass(data as unknown as Parameters<typeof parseOverpass>[0], 0, 0, 150);
  const far = (pts: number[][]) => Math.max(...pts.map((p) => Math.hypot(p[0], p[1])));
  assert.equal(s.ways.length, 1);
  assert.ok(far(s.ways[0].p) <= 150 * 1.15 + 0.01, "the stream ends at the circle");
  assert.ok(far(s.ways[0].p) > 150, "and reaches it");
  for (const a of s.areas) for (const p of a.p) assert.ok(Math.abs(p[0]) <= 225.01 && Math.abs(p[1]) <= 225.01);
  assert.equal(s.areas.length, 1, "the field stays, cut");
});

test("cutting a line at a circle keeps the parts inside, each crossing cut at the rim", () => {
  const parts = clipLine([[-300, 0], [300, 0], [300, 10], [0, 10]], 100);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0].map((p) => p.map((v) => Math.round(v))), [[-100, 0], [100, 0]]);
  assert.equal(Math.round(parts[1][0][0]), 99);
});

test("the ground under the map: one square around the home, with a hole only around what lies below the ground (#1320)", () => {
  const b = house([[0, 0, 12, 8]]);
  const s: Surroundings = { ...base([]), x: 6, z: 4, radius: 100 };
  const flat = placedSurroundings({ ...b, settings: { ...b.settings, surroundings: s } })!.ground!;
  // areas of the map are cut at 1.5 radii: the ground reaches as far
  assert.deepEqual(flat.outer.map(([x, z]) => [Math.round(x), Math.round(z)]), [[-144, 154], [156, 154], [156, -146], [-144, -146]]);
  assert.deepEqual(flat.holes, []);
  // a pool in the lawn and a cut-out patch beside it share one hole; a pool standing on the ground needs none
  const pool = (id: string, x: number, above = false) => ({ id, type: "pool" as const, points: [[x, 10], [x + 4, 10], [x + 4, 13], [x, 13]] as Vec2[], above });
  const garden: Building = { ...b, floors: [{ ...b.floors[0], outdoor: [pool("p", 0), { id: "c", type: "lawn", points: [[4.1, 10], [6, 10], [6, 12], [4.1, 12]], cut: true }, pool("a", 30, true)] }] };
  const holes = placedSurroundings({ ...garden, settings: { ...garden.settings, surroundings: s } })!.ground!.holes;
  assert.equal(holes.length, 1);
  const xs = holes[0].map((p) => p[0]);
  assert.ok(Math.min(...xs) < 0 && Math.max(...xs) > 6 && Math.max(...xs) < 7, JSON.stringify(holes[0]));
});

test("a block around a courtyard comes with its outline: relations are asked for with their members, split outlines are joined (#1511)", () => {
  const q = overpassQuery(LAT, LON, 150);
  assert.match(q, /relation\["building"\];out geom;$/, "`out tags` alone leaves a relation's members out");
  assert.ok(!/relation\["building"\];\s*way/.test(q), "relations are not part of the `out tags geom` set");
  // an outline closed in one way, and one mapped in two pieces (the second one runs backwards)
  assert.equal(joinRings([[[0, 0], [10, 0], [10, 10], [0, 0]]]).length, 1);
  const joined = joinRings([[[0, 0], [10, 0], [10, 10]], [[0, 0], [0, 10], [10, 10]]]);
  assert.deepEqual(joined, [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]);
  assert.deepEqual(joinRings([[[0, 0], [10, 0], [10, 10]]]), [], "a piece that closes nowhere is no building");
  const data = {
    elements: [
      {
        type: "relation" as const,
        tags: { building: "apartments", type: "multipolygon" },
        members: [
          { type: "way", role: "outer", geometry: [ll(-30, -30), ll(30, -30), ll(30, 30)] },
          { type: "way", role: "inner", geometry: [ll(-10, -10), ll(10, -10), ll(10, 10), ll(-10, 10), ll(-10, -10)] },
          { type: "way", role: "outer", geometry: [ll(30, 30), ll(-30, 30), ll(-30, -30)] },
        ],
      },
    ],
  };
  const s = parseOverpass(data as unknown as Parameters<typeof parseOverpass>[0], LAT, LON, 150);
  assert.equal(s.buildings.length, 1, "one block, the courtyard stays filled");
  assert.equal(s.buildings[0].p.length, 4);
});
