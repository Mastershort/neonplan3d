import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding, newFloor, type Room, type Vec2 } from "../model.ts";
import { arrival, FloorMap, Ground, nextFloor, type Obstacle } from "./walk.ts";
import { petMap } from "../fun/pets.ts";

function rect(id: string, x0: number, z0: number, x1: number, z1: number): Room {
  return { id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], floor_material: "wood" };
}

const floor = { ...newFloor("f", "EG", 0), rooms: [rect("r", 0, 0, 8, 5)] };
const building = { ...emptyBuilding(), floors: [floor] };
// a sofa across the middle of the room
const sofa: Obstacle = { c: [4, 2.5], u: [0, 1], hw: 1.2, hd: 0.45 };

/** Points along the way, every 5 cm. */
function along(start: Vec2, way: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  let p = start;
  for (const q of way) {
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.05));
    for (let i = 1; i <= n; i++) out.push([p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n]);
    p = q;
  }
  return out;
}

test("pets walk around furniture; a walk through the house (no obstacles) goes straight", () => {
  const start: Vec2 = [1, 2.5];
  const goal: Vec2 = [7, 2.5];
  const person = new FloorMap(building, floor);
  assert.deepEqual(person.path(start, goal), [goal]);
  const pet = new FloorMap(building, floor, [sofa]);
  const way = pet.path(start, goal);
  assert.ok(way && way.length > 1, "a detour");
  for (const p of along(start, way!)) assert.equal(pet.obstacleAt(p, 0), null, `${p} lies in the sofa`);
});

test("a place on the furniture is reached with a last hop, and left with a first one", () => {
  const pet = new FloorMap(building, floor, [sofa]);
  const onSofa: Vec2 = [4, 2.5];
  const there = pet.path([1, 1], onSofa);
  assert.ok(there && there.at(-1)![0] === 4 && there.at(-1)![1] === 2.5);
  const back = pet.path(onSofa, [7, 4]);
  assert.ok(back && back.length >= 2);
  assert.equal(pet.obstacleAt(back[0], 0), null, "first hop down to the floor");
});

test("an outer door upstairs leads nowhere unless a balcony is drawn behind it; downstairs it leads into the garden (#766)", () => {
  const french = { id: "fd", room_id: "r", edge: 0, offset: 4, width: 1.2, type: "window" as const, sill: 0, height: 2.2, hinge: "left" as const, leaves: 2 as const, swing: "in" as const, cover: null, contact: null, contact2: null, tilt: null };
  const up = { ...newFloor("og", "OG", 2.8), rooms: [rect("r", 0, 0, 8, 5)], openings: [french] };
  assert.equal(new FloorMap({ ...emptyBuilding(), floors: [up] }, up).doors.length, 0);
  // the room's edge 0 runs along z = 0: a balcony in front of it (z < 0)
  const withBalcony = { ...up, outdoor: [{ id: "b", type: "terrace", points: [[2, -2], [6, -2], [6, 0], [2, 0]] }] } as typeof up;
  assert.equal(new FloorMap({ ...emptyBuilding(), floors: [withBalcony] }, withBalcony).doors.length, 1);
  const down = { ...up, elevation: 0 };
  assert.equal(new FloorMap({ ...emptyBuilding(), floors: [down] }, down).doors.length, 1);
});

test("pets stay indoors: only doors between two rooms are ways, never round the outside of the house (#1047)", () => {
  const door = (id: string, room: string, edge: number, offset: number, type: "door" | "garage" | "window" = "door") => ({ id, room_id: room, edge, offset, width: 0.9, type, sill: 0, height: 2.1, hinge: "left" as const, leaves: 1 as const, swing: "in" as const, cover: null, contact: null, contact2: null, tilt: null });
  // two rooms side by side, each with a door to the outside (edge 0 runs along z = 0), the right one a garage door
  const rooms = [rect("a", 0, 0, 4, 5), rect("b", 4, 0, 8, 5)];
  const outside = [door("front", "a", 0, 2), door("gate", "b", 0, 2, "garage"), door("french", "b", 2, 2, "window")];
  const apart = { ...newFloor("f", "EG", 0), rooms, openings: outside };
  const plan = { ...emptyBuilding(), floors: [apart] };
  const from: Vec2 = [1, 3];
  const to: Vec2 = [7, 3];
  // a person walking through the house may take the way round the outside
  assert.ok(new FloorMap(plan, apart).path(from, to));
  // a pet does not: without a door between the rooms it stays in its room
  assert.equal(petMap(FloorMap, plan, apart, new Set(), []).path(from, to), null);
  // with a door between the rooms (edge 1 of room a runs along x = 4) it takes that one
  const joined = { ...apart, openings: [...outside, door("inner", "a", 1, 2.5)] };
  const way = petMap(FloorMap, { ...plan, floors: [joined] }, joined, new Set(), []).path(from, to);
  assert.ok(way && way.every((p) => p[1] > 0.3 && p[1] < 4.7), "through the house");
  // and not while that door is reported shut
  assert.equal(petMap(FloorMap, { ...plan, floors: [joined] }, joined, new Set(["inner"]), []).path(from, to), null);
});

test("upstairs, a door between rooms drawn a wall's width apart is a way, not a door into the air (#970)", () => {
  const door = { id: "d", room_id: "a", edge: 1, offset: 2.5, width: 0.8, type: "door" as const, sill: 0, height: 2.1, hinge: "left" as const, leaves: 1 as const, swing: "in" as const, cover: null, contact: null, contact2: null, tilt: null };
  // two rooms with a 12 cm gap between them: the wall there is room a's "outer" wall, room b has none on that side
  const up = { ...newFloor("og", "OG", 2.75), rooms: [rect("a", 0, 0, 4, 5), { ...rect("b", 4.12, 0, 8, 5), wall_heights: [null, null, null, 0] }], openings: [door] };
  const map = new FloorMap({ ...emptyBuilding(), floors: [up] }, up);
  assert.equal(map.doors.length, 1);
  assert.ok(map.path([1, 2.5], [7, 2.5]), "from room to room");
  // the same door with nothing behind it still leads nowhere
  const alone = { ...up, rooms: [rect("a", 0, 0, 4, 5)] };
  assert.equal(new FloorMap({ ...emptyBuilding(), floors: [alone] }, alone).doors.length, 0);
});

test("a walk starts looking across its room, not out of it through a terrace door", () => {
  // a room 3 m wide and 8 m long with a terrace door in the middle of a long side (edge 1 runs along x = 3)
  const french = { id: "fd", room_id: "r", edge: 1, offset: 4, width: 1.2, type: "window" as const, sill: 0, height: 2.2, hinge: "left" as const, leaves: 2 as const, swing: "in" as const, cover: null, contact: null, contact2: null, tilt: null };
  const ground = { ...newFloor("eg", "EG", 0), rooms: [rect("r", 0, 0, 3, 8)], openings: [french], outdoor: [{ id: "t", type: "terrace", points: [[3, 0], [14, 0], [14, 8], [3, 8]] }] } as unknown as ReturnType<typeof newFloor>;
  const map = new FloorMap({ ...emptyBuilding(), floors: [ground] }, ground);
  const c: Vec2 = [1.5, 4];
  // through the door one sees furthest – that was the start's direction
  assert.ok(map.sight(c, 0) > map.sight(c, Math.PI / 2), "the look through the door is the longest");
  const yaw = map.start().yaw;
  assert.ok(Math.abs(Math.cos(yaw)) < 0.3, `along the room, not at the door (yaw ${yaw})`);
});

test("the stairs lead to the next floor with rooms, and one comes out beside the stairwell, not over it", () => {
  const eg = { ...newFloor("eg", "EG", 0), rooms: [rect("flur", 0, 0, 6, 4)] };
  const stairwell = { id: "hole", type: "stairwell", x: 2, z: 2, rotation: 0, w: 1.2, d: 2, h: 0.02, variant: null };
  const og = { ...newFloor("og", "OG", 3), rooms: [rect("flur_og", 0, 0, 6, 4)], furniture: [stairwell] };
  const attic = { ...newFloor("dach", "Dach", 6), rooms: [] };
  const b = { ...emptyBuilding(), floors: [og, attic, eg] };
  assert.equal(nextFloor(b, eg, 1)?.id, "og");
  assert.equal(nextFloor(b, eg, -1), null);
  // a floor without rooms is not walked on
  assert.equal(nextFloor(b, og, 1), null);
  assert.equal(nextFloor(b, og, -1)?.id, "eg");
  // standing below the stairwell: up there one stands beside it, near where one was
  const up = arrival(new FloorMap(b, og), [2, 2]);
  assert.ok(up);
  const [x0, z0, x1, z1] = [1.4, 1, 2.6, 3];
  const inHole = up[0] > x0 - 0.3 && up[0] < x1 + 0.3 && up[1] > z0 - 0.3 && up[1] < z1 + 0.3;
  assert.ok(!inHole, `arrived over the stairwell at ${up}`);
  assert.ok(Math.hypot(up[0] - 2, up[1] - 2) < 2, `arrived far away at ${up}`);
  // going down there is no stairwell in the way: one stays where one was
  assert.deepEqual(arrival(new FloorMap(b, eg), [4.5, 2]), [4.5, 2]);
  // nor does one come out under the stairwell of the floor above: the stairs stand there
  const down = arrival(new FloorMap(b, eg), [2, 2]);
  assert.ok(down);
  assert.ok(!(down[0] > x0 - 0.3 && down[0] < x1 + 0.3 && down[1] > z0 - 0.3 && down[1] < z1 + 0.3), `arrived on the stairs at ${down}`);
});

test("down the stairs one comes out in the stair room or hall, not in the sauna beside it", () => {
  const eg = { ...newFloor("eg", "EG", 0), rooms: [rect("flur", 0, 0, 8, 4)] };
  const kg = { ...newFloor("kg", "KG", -2.5), rooms: [{ ...rect("sauna", 0, 0, 3, 4), name: "Sauna" }, { ...rect("treppe", 3, 0, 8, 4), name: "Treppe / Kellerflur" }] };
  const b = { ...emptyBuilding(), floors: [eg, kg] };
  const down = arrival(new FloorMap(b, kg), [2.6, 2]);
  assert.ok(down && down[0] > 3, `came out at ${down}`);
});

test("one stands on the highest surface within a step: up a staircase step by step, past a table, down into a stairwell", () => {
  // a flat rectangle as two triangles, at height y
  const quad = (x0: number, z0: number, x1: number, z1: number, y: number) => [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1];
  const floor = quad(0, 0, 6, 4, 0);
  // five steps of 18 cm going up along x from 2 m, and a table top at 75 cm
  const steps = [0, 1, 2, 3, 4].flatMap((i) => quad(2 + i * 0.3, 0, 2.3 + i * 0.3, 1, 0.18 * (i + 1)));
  const table = quad(4, 2, 5, 3, 0.75);
  // a wall face (vertical) is no surface
  const wall = [0, 0, 3.9, 6, 0, 3.9, 6, 2.5, 3.9];
  const g = new Ground([{ positions: [...floor, ...steps, ...table, ...wall], dy: 0 }]);
  assert.equal(g.at(1, 0.5, 0.35), 0);
  // the first step is within reach, the third not from the floor, but from the second step
  assert.ok(Math.abs(g.at(2.15, 0.5, 0.35)! - 0.18) < 1e-6);
  assert.equal(g.at(2.75, 0.5, 0.35), 0);
  assert.ok(Math.abs(g.at(2.75, 0.5, 0.36 + 0.35)! - 0.54) < 1e-6);
  // the table is walked past (too high to step on), the floor under it counts
  assert.equal(g.at(4.5, 2.5, 0.35), 0);
  // a floor 3 m up with a hole: through the hole one finds the floor below
  const upper = new Ground([{ positions: [...quad(0, 0, 2, 4, 0), ...quad(3, 0, 6, 4, 0)], dy: 3 }, { positions: floor, dy: 0 }]);
  assert.equal(upper.at(1, 1, 3.35), 3);
  assert.equal(upper.at(2.5, 1, 3.35), 0);
  // outside everything there is nothing
  assert.equal(g.at(20, 20, 5), null);
});

test("walking at a door a little beside it, the door draws one in instead of the frame stopping one", () => {
  // two rooms side by side, a door in the middle of the wall between them (x = 4, z 2 … 3)
  const two = { ...newFloor("d", "EG", 0), rooms: [rect("a", 0, 0, 4, 5), rect("b", 4, 0, 8, 5)] };
  const door = { id: "dd", room_id: "a", edge: 1, offset: 2.5, width: 0.8, type: "door" as const, sill: 0, height: 2.1, hinge: "left" as const, leaves: 1 as const, swing: "in" as const, cover: null, contact: null, contact2: null, tilt: null };
  const map = new FloorMap({ ...emptyBuilding(), floors: [{ ...two, openings: [door] }] }, { ...two, openings: [door] });
  assert.equal(map.doors.length, 1);
  // 25 cm beside the door's middle, walking straight at the wall: blocked, but nudged toward the middle
  let p: Vec2 = [3.5, 2.25];
  for (let i = 0; i < 60; i++) {
    const next: Vec2 = [p[0] + 0.05, p[1]];
    if (!map.blocked(next)) p = next;
    else p = map.doorNudge(p, 0.05, 0) ?? p;
  }
  assert.ok(p[0] > 4.5, `through the door, at ${p}`);
  // far beside the door (1.5 m), the wall still stops one
  assert.equal(map.doorNudge([3.7, 0.9], 0.05, 0), null);
});

test("a door shut in the walk stops one; looked at, it is the door in front (as a game's use key)", () => {
  const two = { ...newFloor("d", "EG", 0), rooms: [rect("a", 0, 0, 4, 5), rect("b", 4, 0, 8, 5)] };
  const door = { id: "dd", room_id: "a", edge: 1, offset: 2.5, width: 0.8, type: "door" as const, sill: 0, height: 2.1, hinge: "left" as const, leaves: 1 as const, swing: "in" as const, cover: null, contact: null, contact2: null, tilt: null };
  const f = { ...two, openings: [door] };
  const map = new FloorMap({ ...emptyBuilding(), floors: [f] }, f);
  assert.equal(map.blocked([4, 2.5]), false, "open: through the gap");
  assert.equal(map.doorAhead([3, 2.5], 0)?.id, "dd", "looking at it");
  assert.equal(map.doorAhead([3, 2.5], Math.PI), null, "looking away");
  map.closed = new Set(["dd"]);
  assert.equal(map.blocked([4, 2.5]), true, "shut: wall again");
  // a bare passage has no leaf to shut
  const passage = { ...f, openings: [{ ...door, style: "passage" as const }] };
  assert.equal(new FloorMap({ ...emptyBuilding(), floors: [passage] }, passage).doorAhead([3, 2.5], 0), null);
});
