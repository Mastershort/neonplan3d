import assert from "node:assert/strict";
import { test } from "node:test";
import type { Floor, Opening, Room } from "../model.ts";
import { newFloor } from "../model.ts";
import { buildFloorGeometry } from "./build.ts";
import { buildLightSurface, lightColors, type LightSource, shadowed, spillLength, windowCast, zoneOf } from "./lighting.ts";

function rect(id: string, x0: number, z0: number, x1: number, z1: number): Room {
  return { id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], floor_material: "wood" };
}

function surfaceOf(floor: Floor, cell = 0.25) {
  const geo = buildFloorGeometry(floor, 0.24, 0.12);
  return buildLightSurface(floor, geo.walls2d, geo.wallBuckets, geo.openings, cell);
}

const lamp = (x: number, z: number, color: [number, number, number], room = 0, extra: Partial<LightSource> = {}): LightSource => ({
  x,
  y: 2.4,
  z,
  color,
  level: 1,
  kind: "ceiling",
  room,
  ...extra,
});

/** Colour of the floor vertex nearest to (x, z). */
function floorAt(s: ReturnType<typeof surfaceOf>, colors: Float32Array, x: number, z: number): number[] {
  let best = -1;
  let bestD = Infinity;
  for (let v = 0; v < s.room.length; v++) {
    if (s.normal[v * 3 + 1] !== 1) continue;
    const d = Math.hypot(s.pos[v * 3] - x, s.pos[v * 3 + 2] - z);
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return [colors[best * 3], colors[best * 3 + 1], colors[best * 3 + 2]];
}

test("the surface covers room floors and the room side of the walls", () => {
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 4, 3)] };
  const s = surfaceOf(floor);
  const floorQuads = [...Array(s.room.length / 6).keys()].filter((q) => s.normal[q * 18 + 1] === 1).length;
  assert.equal(floorQuads, 16 * 12);
  // four walls, three bands each, 16 or 12 cells long, on the room side and (exterior walls) outside
  assert.equal(s.room.length / 6 - floorQuads, 2 * 3 * 2 * (16 + 12));
});

test("an outdoor lamp lights the lawn and the facade, not the room behind the wall", () => {
  const floor = {
    ...newFloor("f", "F", 0),
    rooms: [rect("a", 0, 0, 4, 3)],
    outdoor: [{ id: "l", type: "lawn" as const, points: [[0, 3.3], [4, 3.3], [4, 6], [0, 6]] as [number, number][] }],
  };
  const s = surfaceOf(floor);
  const outside = floor.rooms.length;
  const c = lightColors(s, [lamp(2, 4, [1, 1, 1], outside, { y: 0.6, kind: "omni" })]);
  let lawn = 0;
  let facade = 0;
  let room = 0;
  for (let v = 0; v < s.room.length; v++) {
    const lit = c[v * 3];
    if (s.room[v] === 0) room = Math.max(room, lit);
    else if (s.normal[v * 3 + 1] === 1) lawn = Math.max(lawn, lit);
    else facade = Math.max(facade, lit);
  }
  assert.ok(lawn > 0.1 && facade > 0.1, `lawn ${lawn}, facade ${facade}`);
  assert.equal(room, 0);
});

test("two RGB ceiling lights mix: red on the left, blue on the right, both in the middle", () => {
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("k", 0, 0, 6, 3)] };
  const s = surfaceOf(floor);
  const colors = lightColors(s, [lamp(1.5, 1.5, [1, 0, 0]), lamp(4.5, 1.5, [0, 0, 1])]);
  const left = floorAt(s, colors, 1.5, 1.5);
  const right = floorAt(s, colors, 4.5, 1.5);
  const mid = floorAt(s, colors, 3, 1.5);
  assert.ok(left[0] > 0.25 && left[0] > left[2] * 3, `left ${left}`);
  assert.ok(right[2] > 0.25 && right[2] > right[0] * 3, `right ${right}`);
  assert.ok(mid[0] > 0.1 && mid[2] > 0.1 && Math.abs(mid[0] - mid[2]) < 0.05, `middle ${mid}`);
  // brightness matters
  const dim = lightColors(s, [lamp(1.5, 1.5, [1, 0, 0], 0, { level: 0.2 })]);
  assert.ok(floorAt(s, dim, 1.5, 1.5)[0] < left[0] / 2);
});

test("light stays in its room unless a door connects the rooms", () => {
  const closed = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 4, 3), rect("b", 4, 0, 8, 3)] };
  const s1 = surfaceOf(closed);
  const c1 = lightColors(s1, [lamp(3.5, 1.5, [1, 1, 1])]);
  assert.equal(floorAt(s1, c1, 4.5, 1.5)[0], 0);

  const door: Opening = { id: "d", room_id: "a", edge: 1, offset: 1.5, width: 0.9, type: "door", sill: 0, height: 2.05, hinge: "left", leaves: 1, swing: "in", cover: null, contact: null, contact2: null, tilt: null };
  const withDoor = { ...closed, openings: [door] };
  const s2 = surfaceOf(withDoor);
  assert.equal(s2.doors.length, 1);
  const c2 = lightColors(s2, [lamp(3.5, 1.5, [1, 1, 1])]);
  const through = floorAt(s2, c2, 4.4, 1.5)[0];
  assert.ok(through > 0.05, `light through the door ${through}`);
  assert.ok(through < floorAt(s2, c2, 3.5, 1.5)[0]);
  // a closed door lets nothing through
  const c3 = lightColors(s2, [lamp(3.5, 1.5, [1, 1, 1])], 0.7, [0]);
  assert.equal(floorAt(s2, c3, 4.4, 1.5)[0], 0);
});

test("a spot lights a small circle, a ceiling light a wide area", () => {
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 6, 6)] };
  const s = surfaceOf(floor);
  const spot = lightColors(s, [lamp(3, 3, [1, 1, 1], 0, { kind: "spot" })]);
  const wide = lightColors(s, [lamp(3, 3, [1, 1, 1])]);
  const ratio = (c: Float32Array) => floorAt(s, c, 5, 3)[0] / floorAt(s, c, 3, 3)[0];
  assert.ok(ratio(spot) < ratio(wide) / 2);
});

test("wall light leaves out windows", () => {
  const win: Opening = { id: "w", room_id: "a", edge: 0, offset: 2, width: 1.2, type: "window", sill: 0.9, height: 1.3, hinge: "left", leaves: 1, swing: "in", cover: null, contact: null, contact2: null, tilt: null };
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 4, 3)], openings: [win] };
  const s = surfaceOf(floor);
  // centres of the lit cells on the window's wall (edge 0 runs along z = 0)
  const centres: [number, number][] = [];
  for (let q = 0; q < s.pos.length / 18; q++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let v = 0; v < 6; v++) {
      x += s.pos[q * 18 + v * 3] / 6;
      y += s.pos[q * 18 + v * 3 + 1] / 6;
      z += s.pos[q * 18 + v * 3 + 2] / 6;
    }
    if (y > 0.05 && Math.abs(z) < 0.2) centres.push([x, y]);
  }
  // the offset is the window's centre: it spans x 1.4–2.6
  const inWindow = (x: number) => x > 1.45 && x < 2.55;
  // the hole matches the window: nothing over the glass, cells right below the sill and above the top
  assert.equal(centres.filter(([x, y]) => inWindow(x) && y > 0.92 && y < 2.18).length, 0);
  assert.ok(centres.some(([x, y]) => inWindow(x) && y > 0.3 && y < 0.88), "cells below the sill");
  assert.ok(centres.some(([x, y]) => inWindow(x) && y > 2.22 && y < floor.height - 0.02), "cells above the top");
  // the columns end at the window's sides: a cell right beside the frame, none across it
  assert.ok(centres.some(([x, y]) => x > 1.2 && x < 1.4 && y > 1 && y < 2), "cell beside the window");
  assert.equal(centres.filter(([x, y]) => x > 1.3 && x < 1.5 && y > 1 && y < 2 && x > 1.4).length, 0);
});

test("joined rooms keep the outside zone for outdoor lamps (#160)", () => {
  assert.equal(zoneOf([0, 0, 2], 1), 0);
  assert.equal(zoneOf([0, 0, 2], 2), 2);
  assert.equal(zoneOf([0, 0, 2], 3), 3);
  assert.equal(zoneOf(null, 3), 3);
  assert.equal(zoneOf([0, 0], -1), -1);
});

test("a free-standing wall in a room casts a shadow; light passes over a low one and through its door (#300)", () => {
  const base = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 6, 3)] };
  const at = (walls: NonNullable<Floor["walls"]>, openings: Opening[] = []) => {
    const s = surfaceOf({ ...base, walls, openings });
    const c = lightColors(s, [lamp(1.5, 1.5, [1, 1, 1], 0, { y: 1.4, kind: "omni" })]);
    return { near: floorAt(s, c, 2, 1.5)[0], behind: floorAt(s, c, 3.6, 1.5)[0] };
  };
  const open = at([]);
  assert.ok(open.behind > 0.05, `no wall ${open.behind}`);
  const drywall = at([{ id: "w", a: [3, 0], b: [3, 3] }]);
  assert.equal(drywall.behind, 0);
  assert.ok(Math.abs(drywall.near - open.near) < 1e-6, "the lamp's side stays as bright");
  // the light falls past the top of a low wall onto the floor behind it
  assert.ok(at([{ id: "w", a: [3, 0], b: [3, 3], height: 0.3 }]).behind > 0);
  // a passage in the drywall lets the light through
  const passage: Opening = { id: "p", room_id: "a", edge: 0, offset: 1.5, width: 1.2, type: "door", sill: 0, height: 2.05, hinge: "left", leaves: 1, swing: "in", cover: null, contact: null, contact2: null, tilt: null, wall: "w" };
  assert.ok(at([{ id: "w", a: [3, 0], b: [3, 3] }], [passage]).behind > 0.05);
});

test("floor cells end at the room's edge, not in the neighbouring room (#290, #300)", () => {
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 3.9, 3.1), rect("b", 3.9, 0, 7, 3.1)] };
  const s = surfaceOf(floor);
  for (let v = 0; v < s.room.length; v++) {
    if (s.room[v] !== 0 || s.normal[v * 3 + 1] !== 1) continue;
    assert.ok(s.pos[v * 3] <= 3.9 + 1e-6 && s.pos[v * 3 + 2] <= 3.1 + 1e-6, `vertex ${s.pos[v * 3]}, ${s.pos[v * 3 + 2]}`);
  }
});

test("shadowed: a wall between lamp and point, its height and its openings", () => {
  const wall = { a: [2, 0] as [number, number], b: [2, 4] as [number, number], h: 2.5, ra: 0, rb: 0, gaps: [{ s0: 1, s1: 2, y0: 0, y1: 2 }] };
  const s = { x: 0, y: 1.5, z: 3 };
  assert.equal(shadowed(s, [wall], 4, 0, 3), true);
  assert.equal(shadowed(s, [wall], 1.9, 0, 3), false);
  // through the opening (z 1..2 along the wall)
  assert.equal(shadowed({ x: 0, y: 1.5, z: 1.5 }, [wall], 4, 0, 1.5), false);
  // over a low wall
  assert.equal(shadowed(s, [{ ...wall, h: 0.5 }], 4, 0, 3), false);
  // past the wall's end
  assert.equal(shadowed({ x: 0, y: 1.5, z: 5 }, [wall], 4, 0, 5), false);
});

test("doors on one wall line between several rooms lead into the room they sit in (#444)", () => {
  const floor: Floor = { ...newFloor("eg", "EG", 0), rooms: [rect("flur", 0, 0, 8, 3), rect("bad", 2, 3, 4, 6), rect("schlaf", 5, 3, 8, 6)] };
  const door = (id: string, offset: number): Opening => ({ id, room_id: "flur", edge: 2, offset, width: 0.9, type: "door", sill: 0, height: 2.05, hinge: "left", leaves: 1, swing: "in", cover: null, contact: null, contact2: null, tilt: null });
  // edge 2 runs from (8, 3) to (0, 3): the bathroom door at x = 3, the bedroom door at x = 6.5
  floor.openings = [door("bad", 5), door("schlaf", 1.5)];
  const s = surfaceOf(floor);
  const rooms = (id: string) => {
    const d = s.doors.find((x) => x.id === id)!;
    return [d.a, d.b].sort();
  };
  assert.deepEqual(rooms("bad"), [0, 1]);
  assert.deepEqual(rooms("schlaf"), [0, 2]);
});

test("the floor's light cells cover an L-shaped room off the grid exactly – no dark strip, nothing past its walls", () => {
  // the inner corner (2.1, 1.7) lies between grid lines of 0.25 m
  const l: Room = { id: "l", name: "l", area_id: null, points: [[0, 0], [4, 0], [4, 1.7], [2.1, 1.7], [2.1, 3], [0, 3]], floor_material: "wood" };
  const s = surfaceOf({ ...newFloor("f", "Floor", 0), rooms: [l] });
  let area = 0;
  for (let v = 0; v < s.room.length; v += 3) {
    if (s.normal[v * 3 + 1] !== 1) continue;
    const [ax, az, bx, bz, cx, cz] = [s.pos[v * 3], s.pos[v * 3 + 2], s.pos[v * 3 + 3], s.pos[v * 3 + 5], s.pos[v * 3 + 6], s.pos[v * 3 + 8]];
    area += Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
  }
  assert.ok(Math.abs(area - (4 * 1.7 + 2.1 * 1.3)) < 1e-6, `${area}`);
});

test("a sloping wall: its lit face ends below the slope and it blocks light only below it (#821)", () => {
  // edge 0 from (0,0) to (4,0): 1.45 m high at the start, 0.05 m at the end (beside a stair)
  const room = { ...rect("r", 0, 0, 4, 3), wall_slopes: [[1.45, 0.05] as [number, number], null, null, null] };
  const floor: Floor = { ...newFloor("f", "Floor", 0), rooms: [room], height: 2.5 };
  const s = surfaceOf(floor);
  // the wall's lit face towards the room (normal +z, near z = 0): no vertex above the slope there
  for (let v = 0; v < s.room.length; v++) {
    if (s.normal[v * 3 + 2] < 0.9 || Math.abs(s.pos[v * 3 + 2]) > 0.2) continue;
    const x = Math.min(4, Math.max(0, s.pos[v * 3]));
    const top = 1.45 + (0.05 - 1.45) * (x / 4);
    assert.ok(s.pos[v * 3 + 1] <= top + 1e-3, `vertex at x ${s.pos[v * 3].toFixed(2)} y ${s.pos[v * 3 + 1].toFixed(3)} above the slope ${top.toFixed(3)}`);
  }
  // as a blocker: a line crossing the wall at 1 m height is stopped near the high end, passes near the low end
  const wall = s.blockers.find((b) => Math.abs(b.a[1]) < 0.2 && Math.abs(b.b[1]) < 0.2)!;
  assert.ok(wall.h1 !== undefined);
  const lamp0 = { x: 0.5, y: 1, z: 1 };
  assert.equal(shadowed(lamp0, [wall], 0.5, 1, -1), true);
  const lamp1 = { x: 3.5, y: 1, z: 1 };
  assert.equal(shadowed(lamp1, [wall], 3.5, 1, -1), false);
});

test("a window's light at night ends at the edge of the balcony it looks onto, not on the drive below (#822)", () => {
  // a balcony 1.5 m deep at the floor's level, the driveway 2.8 m below past its edge
  const balcony = (_s: number, d: number) => (d < 1.5 ? 0.02 : -2.8);
  const len = spillLength(balcony, 0.02, 3.2);
  assert.ok(len > 1.3 && len <= 1.5, `${len}`);
  // level ground: the full reach
  assert.equal(spillLength(() => -0.2, -0.2, 3.2), 3.2);
});

test("a lamp lights the ground through a window as a cone from the lamp: shifted away from it, below the sill's shadow (#954)", () => {
  // a window 1.2 m wide in a wall along x (the room lies at z > 0, outside is z < 0), sill 0.9, top 2.1
  const win = { start: [0, 0] as [number, number], axis: [1, 0] as [number, number], out: [0, -1] as [number, number], width: 1.2, sill: 0.9, top: 2.1 };
  // a ceiling lamp 2 m inside, 1 m to the left of the window's start, on lawn 0.2 m below the floor
  const c = windowCast({ x: -1, y: 2.4, z: 2 }, win, -0.2, 6);
  assert.ok(c);
  assert.equal(c.D, 2);
  assert.equal(c.ls, -1);
  // the sill's ray lands 2 * 1.1 / 1.5 m out; the top's ray would land 15 m out, capped
  assert.ok(Math.abs(c.d0 - 1.4667) < 0.01, `${c.d0}`);
  assert.equal(c.d1, 6);
  // right at the wall the patch spans the window; further out it moves to the right, away from the lamp
  assert.deepEqual(c.edge(0).map((v) => Math.round(v * 100) / 100), [0, 1.2]);
  const far = c.edge(2);
  assert.ok(Math.abs(far[0] - 1) < 0.01 && Math.abs(far[1] - 3.4) < 0.01, `${far}`);
  // a lamp below the sill, or one outside, throws nothing onto the ground
  assert.equal(windowCast({ x: 0.6, y: 0.5, z: 2 }, win, -0.2, 6), null);
  assert.equal(windowCast({ x: 0.6, y: 2.4, z: -2 }, win, -0.2, 6), null);
  // a floor lamp far inside: its rays through the sill land beyond the reach
  assert.equal(windowCast({ x: 0.6, y: 1.2, z: 5 }, win, -0.2, 6), null);
});

test("a lamp that only changes colour is lit the same as on a fresh surface (colour effects reuse the light, #885)", () => {
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("k", 0, 0, 6, 3)] };
  const s = surfaceOf(floor);
  lightColors(s, [lamp(1.5, 1.5, [1, 0, 0]), lamp(4.5, 1.5, [0, 0, 1])]);
  const again = lightColors(s, [lamp(1.5, 1.5, [0, 1, 0]), lamp(4.5, 1.5, [1, 1, 0])]);
  const fresh = lightColors(surfaceOf(floor), [lamp(1.5, 1.5, [0, 1, 0]), lamp(4.5, 1.5, [1, 1, 0])]);
  assert.deepEqual([...again], [...fresh]);
  // a lamp switched off is gone from the light
  const one = lightColors(s, [lamp(1.5, 1.5, [0, 1, 0])]);
  assert.deepEqual([...one], [...lightColors(surfaceOf(floor), [lamp(1.5, 1.5, [0, 1, 0])])]);
});

/** Area and x range of the lit outdoor floor (facing up, outside zone). */
function outdoorFloor(s: ReturnType<typeof surfaceOf>, outside: number) {
  let area = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  const ys: number[] = [];
  for (let v = 0; v < s.room.length; v += 3) {
    if (s.room[v] !== outside || s.normal[v * 3 + 1] !== 1) continue;
    const [ax, az, bx, bz, cx, cz] = [s.pos[v * 3], s.pos[v * 3 + 2], s.pos[v * 3 + 3], s.pos[v * 3 + 5], s.pos[v * 3 + 6], s.pos[v * 3 + 8]];
    area += Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
    for (const k of [0, 1, 2]) {
      minX = Math.min(minX, s.pos[(v + k) * 3]);
      maxX = Math.max(maxX, s.pos[(v + k) * 3]);
      ys.push(s.pos[(v + k) * 3 + 1]);
    }
  }
  return { area, minX, maxX, ys };
}

test("outdoor light cells end at a terrace's edge off the grid – no overhang, no dark strip (#957)", () => {
  const floor: Floor = {
    ...newFloor("f", "F", 0),
    rooms: [],
    outdoor: [{ id: "t", type: "terrace", points: [[9.858, 7], [15.058, 7], [15.058, 12], [9.858, 12]] }],
  };
  const s = surfaceOf(floor);
  const f = outdoorFloor(s, 0);
  assert.ok(Math.abs(f.area - 5.2 * 5) < 1e-6, `area ${f.area}`);
  assert.ok(f.minX > 9.858 - 1e-6 && f.maxX < 15.058 + 1e-6, `x ${f.minX} … ${f.maxX}`);
});

test("a slab over its beams: the light lies on the slab, whatever is listed after it (#957)", () => {
  const floor: Floor = {
    ...newFloor("f", "F", 0),
    rooms: [],
    outdoor: [
      { id: "slab", type: "terrace", points: [[0.1, 0.1], [4.1, 0.1], [4.1, 3.1], [0.1, 3.1]] },
      { id: "beam", type: "path", points: [[0.1, 1.4], [4.1, 1.4], [4.1, 1.8], [0.1, 1.8]] },
    ],
  };
  const s = surfaceOf(floor);
  const f = outdoorFloor(s, 0);
  // one surface, no spot lit twice: the area is the slab's, every vertex at the slab's top
  assert.ok(Math.abs(f.area - 12) < 1e-6, `area ${f.area}`);
  const top = outdoorFloor(surfaceOf({ ...floor, outdoor: floor.outdoor!.slice(0, 1) }), 0).ys[0];
  assert.ok(f.ys.every((y) => Math.abs(y - top) < 1e-6), `heights ${Math.min(...f.ys)} … ${Math.max(...f.ys)}, slab ${top}`);
});

test("a path cut into a lawn and a lawn beside a terrace share their cells without gaps or overlaps (#957)", () => {
  const floor: Floor = {
    ...newFloor("f", "F", 0),
    rooms: [],
    outdoor: [
      { id: "lawn", type: "lawn", points: [[0, 0], [6.13, 0], [6.13, 4.07], [0, 4.07]] },
      { id: "path", type: "path", cut: true, points: [[2.04, 0], [2.91, 0], [2.91, 4.07], [2.04, 4.07]] },
      { id: "terr", type: "terrace", points: [[6.13, 0], [8.4, 0], [7.9, 4.07], [6.13, 4.07]] },
    ],
  };
  const s = surfaceOf(floor);
  const f = outdoorFloor(s, 0);
  const want = 6.13 * 4.07 + ((2.27 + 1.77) / 2) * 4.07;
  assert.ok(Math.abs(f.area - want) < 1e-5, `area ${f.area}, want ${want}`);
});

test("a lamp behind a wall of its room sends no light through the door into the next room (#954)", () => {
  // an L: the lamp stands in its foot, the door leads out of the top of its arm – the corner hides it
  const l: Room = { id: "l", name: "l", area_id: null, points: [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]], floor_material: "wood" };
  const floor: Floor = { ...newFloor("f", "F", 0), rooms: [l, rect("b", 0, 5, 2, 7)] };
  floor.openings = [{ id: "d", room_id: "l", edge: 4, offset: 0.55, width: 0.9, type: "door", sill: 0, height: 2.05, hinge: "left", leaves: 1, swing: "in", cover: null, contact: null, contact2: null, tilt: null }];
  const s = surfaceOf(floor);
  const litIn = (room: number, c: Float32Array) => {
    let m = 0;
    for (let v = 0; v < s.room.length; v++) if (s.room[v] === room) m = Math.max(m, c[v * 3]);
    return m;
  };
  const hidden = lightColors(s, [lamp(5.5, 1, [1, 1, 1], 0, { kind: "omni", y: 1.2 })], 0.7, [1]);
  assert.equal(litIn(1, hidden), 0);
  // a lamp in the arm, in sight of the door, still lights the room behind it
  const seen = lightColors(s, [lamp(1, 3.5, [1, 1, 1], 0, { kind: "omni", y: 1.2 })], 0.7, [1]);
  assert.ok(litIn(1, seen) > 0.05, `${litIn(1, seen)}`);
});

test("a huge lawn takes light cells only near the house and near what stands on it (#1330)", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.rooms = [rect("house", 0, 0, 8, 6)];
  floor.outdoor = [{ id: "lawn", type: "lawn", points: [[-100, -100], [100, -100], [100, 100], [-100, 100]] } as never];
  // a lamp post far out on the lawn
  floor.furniture = [{ id: "post", type: "lamp_floor", x: 70, z: 70, w: 0.3, d: 0.3, h: 1.8, rotation: 0 } as never];
  const s = surfaceOf(floor, 0.5);
  const outside = floor.rooms.length;
  let near = 0;
  let post = 0;
  let far = 0;
  for (let v = 0; v < s.room.length; v++) {
    if (s.room[v] !== outside || s.normal[v * 3 + 1] !== 1) continue;
    const [x, z] = [s.pos[v * 3], s.pos[v * 3 + 2]];
    if (Math.hypot(x - 70, z - 70) < 6) post++;
    else if (x > -4 && x < 12 && z > -4 && z < 10) near++;
    else if (Math.abs(x) > 40 && Math.abs(z) > 40 && Math.hypot(x - 70, z - 70) > 25) far++;
  }
  assert.ok(near > 100, "cells round the house");
  assert.ok(post > 100, "cells round the lamp post");
  assert.equal(far, 0, "no cells out on the empty lawn");
  // the lamp still lights the lawn under it
  const colors = lightColors(s, [lamp(70, 70, [1, 1, 1], outside)]);
  let lit = 0;
  for (let v = 0; v < s.room.length; v++) if (s.room[v] === outside && colors[v * 3] > 0.05) lit++;
  assert.ok(lit > 20);
});

test("the light on a wall of decoration goes with it (fold kind 5); on a shared wall it stays", () => {
  const floor = { ...newFloor("f", "F", 0), rooms: [rect("a", 0, 0, 4, 3), rect("b", 4, 0, 7, 3)] } as Floor;
  const geo = buildFloorGeometry(floor, 0.3, 0.12, [], [], undefined, null, undefined, new Set(["b"]));
  const s = buildLightSurface(floor, geo.walls2d, geo.wallBuckets, geo.openings, 0.25, [], undefined, geo.wallDecor);
  let decor = 0;
  for (let v = 0; v < s.fold.length; v++) {
    if (s.normal[v * 3 + 1] > 0.5) continue; // the floor
    const x = s.pos[v * 3];
    if (s.fold[v] === 80) decor++;
    if (x < 3.8) assert.notEqual(s.fold[v], 80, `own wall at x = ${x}`);
  }
  assert.ok(decor > 0);
});
