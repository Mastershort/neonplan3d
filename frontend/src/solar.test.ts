import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding, newFloor, type Building, type RoofSection, type SolarField } from "./model.ts";
import { bestFace, clampField, rowCounts, proposeWindow, roofWindowsOver, faceAt, faceCompass, fieldFace, fieldModules, fieldPlan, fieldCenter, groundFace, groundFloor, moveField, proposeField, proposeGroundField, proposeWallField, roofFaces, turnGroundField, wallFaces, windowCorners } from "./solar.ts";

/** A 10 × 8 m house of one floor (walls 2.5 m high) with the given roof. */
function house(roof: Building["settings"]["roof"]): Building {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), height: 2.5, rooms: [{ id: "r", name: "R", area_id: null, points: [[0, 0], [10, 0], [10, 8], [0, 8]], floor_material: "wood" }] }];
  b.settings = { ...b.settings, wall_exterior: 0.24, roof };
  return b;
}

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test("a gable roof has two faces with the roof's pitch, modules lie in the slope", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const faces = roofFaces(b);
  assert.deepEqual(faces.map((f) => f.key), ["main:a", "main:b"]);
  const f = faces[1];
  near(f.pitch, 35);
  // half the depth (8 m + 2 × 0.64 m) up the slope
  near(f.ls, (8 + 2 * 0.64) / 2 / Math.cos((35 * Math.PI) / 180));
  const field: SolarField = { id: "s", face: f.key, u: 1, v: 0.5, rows: 2, cols: 3, portrait: true };
  const mods = fieldModules(f, field);
  assert.equal(mods.length, 6);
  // every corner sits 7 cm above the slope: the slope's height grows by tan(35°) per metre towards the ridge
  for (const m of mods) {
    for (const p of m.corners) {
      const dz = Math.abs(p[2] - 4); // distance from the ridge line in the plan (z = 4)
      const roofY = 2.5 + (4.64 - dz) * Math.tan((35 * Math.PI) / 180);
      assert.ok(p[1] > roofY && p[1] - roofY < 0.1, `${p[1]} vs roof ${roofY}`);
    }
  }
});

test("modules that would leave the face are left out", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const f = roofFaces(b)[0];
  const mods = fieldModules(f, { id: "s", face: f.key, u: 0, v: 0, rows: 10, cols: 20, portrait: true });
  assert.ok(mods.length > 0 && mods.length < 200);
  for (const m of mods) for (const p of m.corners) assert.ok(p[0] >= -0.65 && p[0] <= 10.65);
});

test("a proposed field fits its face completely", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  for (const f of roofFaces(b)) {
    const field = proposeField(f, "s");
    assert.equal(fieldModules(f, field).length, field.rows * field.cols);
    assert.ok(field.cols >= 6);
  }
});

test("hip roof faces narrow towards the ridge", () => {
  const sec: RoofSection = { id: "h", x0: 0, z0: 0, x1: 10, z1: 8, shape: "hip", axis: "x", eave_a: 2.5, eave_b: 2.5, pitch_a: 30, pitch_b: 30, base: 2.5 };
  const b = house({ type: "custom", pitch: 30, overhang: 0.4, sections: [sec] });
  const [a] = roofFaces(b);
  assert.equal(a.key, "h:a");
  // with the 0.4 m overhang: 10.8 m along the eave, the ridge 4 m in from the walls (4.4 m from the eave's end)
  const [l0, r0] = a.span(0);
  const [l1, r1] = a.span(a.ls);
  near(l0, 0);
  near(r0, 10.8);
  near(l1, 4.4);
  near(r1, 6.4);
  // the face starts at the eave, 0.4 m beyond the wall and lower by the overhang's rise
  near(a.o[2], -0.4);
  near(a.o[1], 2.5 - 0.4 * Math.tan((30 * Math.PI) / 180));
  const field = proposeField(a, "s");
  assert.equal(fieldModules(a, field).length, field.rows * field.cols);
});

test("on a flat roof the modules stand on tilted frames", () => {
  const b = house({ type: "flat", pitch: 0, overhang: 0.2 });
  const [f] = roofFaces(b);
  assert.ok(f.flat);
  const field = { ...proposeField(f, "s"), tilt: 20 };
  const [m] = fieldModules(f, field);
  // the upper edge is higher by the module height times sin(20°)
  near(m.corners[3][1] - m.corners[0][1], 1.72 * Math.sin((20 * Math.PI) / 180), 1e-9);
  assert.equal(m.posts.length, 4);
  // flipped: it leans the other way
  const [mf] = fieldModules(f, { ...field, flip: true });
  assert.ok(mf.corners[0][1] < mf.corners[3][1]);
  assert.notDeepEqual(mf.corners[0], m.corners[0]);
});

test("faces know their compass direction; the best face looks south", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const faces = roofFaces(b);
  // north is up in the plan (-z): side a looks north, side b south
  assert.equal(faceCompass(faces[0], 0), "n");
  assert.equal(faceCompass(faces[1], 0), "s");
  assert.equal(bestFace(faces, 0)?.key, "main:b");
  // north pointing down the plan turns it round
  assert.equal(bestFace(faces, 180)?.key, "main:a");
  assert.equal(fieldPlan(faces[1], proposeField(faces[1], "s"))[0].length, 4);
});

test("rows of their own length (4, 4, 3), aligned, and single modules switched off", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const f = roofFaces(b)[1];
  const field: SolarField = { id: "s", face: f.key, u: 1, v: 0.3, rows: 1, cols: 1, portrait: true, layout: [4, 4, 3] };
  assert.equal(fieldModules(f, field).length, 11);
  const xs = (fl: SolarField, row: number) => fieldModules(f, fl).filter((m) => m.cell.startsWith(`${row}:`)).map((m) => Math.min(...m.corners.map((p) => p[0])));
  // left aligned: the short row starts where the others start; right aligned: one module further
  assert.equal(Math.min(...xs(field, 2)), Math.min(...xs(field, 0)));
  near(Math.min(...xs({ ...field, align: "right" }, 2)) - Math.min(...xs(field, 0)), 1.13 + 0.025);
  const off = { ...field, skip: ["0:0", "2:2"] };
  assert.equal(fieldModules(f, off).length, 9);
  // the editor still sees the switched-off ones
  assert.equal(fieldModules(f, off, true).filter((m) => m.skipped).length, 2);
});

test("the face under a plan point, and a field kept on its face", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const faces = roofFaces(b);
  // the south half of the plan (z > 4) is face b, the north half face a
  assert.equal(faceAt(faces, [5, 6])?.face.key, "main:b");
  assert.equal(faceAt(faces, [5, 2])?.face.key, "main:a");
  assert.equal(faceAt(faces, [30, 2]), null);
  const f = faces[1];
  const far: SolarField = { id: "s", face: f.key, u: 40, v: 9, rows: 2, cols: 3, portrait: true };
  const kept = clampField(f, far);
  assert.equal(fieldModules(f, { ...far, ...kept }).length, 6);
});

test("a garden field stands beside the house on frames, turned as wanted", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const f = proposeGroundField(b, "g");
  const face = fieldFace(b, f)!;
  assert.ok(face.unbounded && face.flat);
  const mods = fieldModules(face, f);
  assert.equal(mods.length, 8);
  // beside the house (it reaches to x = 10), standing on the ground (-0.2 below the ground floor)
  for (const m of mods) for (const p of m.corners) assert.ok(p[0] > 12 && p[1] > -0.2);
  // turned by 90°, the rows run along z instead of x
  const turned = fieldModules(groundFace(b, { ...f, rotation: 90 }), { ...f, rotation: 90 });
  const spanX = (ms: typeof mods) => Math.max(...ms.flatMap((m) => m.corners.map((p) => p[0]))) - Math.min(...ms.flatMap((m) => m.corners.map((p) => p[0])));
  assert.ok(spanX(turned) < spanX(mods));
});

test("turning a garden field keeps it in place, turning about its middle", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const f = proposeGroundField(b, "g");
  const before = fieldCenter(groundFace(b, f), f);
  const turned = { ...f, ...turnGroundField(b, f, 45) };
  const after = fieldCenter(groundFace(b, turned), turned);
  near(after[0], before[0], 0.01);
  near(after[1], before[1], 0.01);
  assert.equal(turned.rotation, 45);
});

test("house walls carry upright fields; close in front of a wall the wall wins over the roof", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const walls = wallFaces(b);
  assert.equal(walls.length, 4);
  const south = walls.find((w) => faceCompass(w, 0) === "s")!;
  const f = proposeWallField(b, "w", "eg")!;
  assert.equal(f.face, south.key);
  const mods = fieldModules(south, f);
  assert.ok(mods.length >= 4);
  // upright: the module's lower and upper edge differ in height, not in the plan
  const m = mods[0];
  assert.ok(m.corners[3][1] - m.corners[0][1] > 1);
  near(m.corners[3][2], m.corners[0][2], 1e-9);
  // 10 cm in front of the south wall (outer face at z = 8.24) under the roof overhang: the wall
  const all = [...roofFaces(b), ...walls];
  assert.equal(faceAt(all, [5, 8.34])?.face.key, south.key);
  // 38 cm out, still under the overhang (the eave is at 8.64): the roof
  assert.equal(faceAt(all, [5, 8.62])?.face.key, "main:b");
});

test("a wall field in portrait fits after moving back, and tilts away from the wall", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const f = proposeWallField(b, "w", "eg")!;
  const face = fieldFace(b, f)!;
  // portrait modules are 1.72 m high: at the old height they leave the wall, kept on it they fit
  const portrait = { ...f, portrait: true };
  assert.equal(fieldModules(face, portrait).length, 0);
  assert.ok(fieldModules(face, { ...portrait, ...clampField(face, portrait) }).length > 0);
  // tilted 30°: the upper edge stands off the wall by sin(30°) of the module height
  const tilted = { ...f, tilt: 30 };
  const [m] = fieldModules(face, tilted);
  const off = (p: number[]) => (p[0] - face.o[0]) * face.n[0] + (p[2] - face.o[2]) * face.n[2];
  near(off(m.corners[3]) - off(m.corners[0]), 1.13 * Math.sin(Math.PI / 6), 1e-9);
  assert.equal(m.posts.length, 2);
});

test("a hip roof offers its two hip ends for modules too (D158)", () => {
  const sec: RoofSection = { id: "h", x0: 0, z0: 0, x1: 10, z1: 8, shape: "hip", axis: "x", eave_a: 2.5, eave_b: 2.5, pitch_a: 30, pitch_b: 30, base: 2.5 };
  const b = house({ type: "custom", pitch: 30, overhang: 0.4, sections: [sec] });
  const faces = roofFaces(b);
  assert.deepEqual(faces.map((f) => f.key), ["h:a", "h:b", "h:c", "h:d"]);
  const [c, d] = faces.slice(2);
  // symmetric hip: the ends slope like the sides, look along -x and +x, and narrow to a point
  near(c.pitch, 30, 1e-4);
  near(d.pitch, 30, 1e-4);
  assert.ok(c.facing[0] < -0.99 && d.facing[0] > 0.99);
  near(c.lu, 8.8);
  const [l1, r1] = c.span(c.ls);
  near(l1, r1);
  const field = proposeField(c, "s");
  assert.ok(field.rows * field.cols > 0);
  assert.equal(fieldModules(c, field).length, field.rows * field.cols);
});

test("garden fields stand on the ground floor, not in the cellar below it (#192)", () => {
  const b = house({ type: "flat", pitch: 0, overhang: 0 });
  const room = b.floors[0].rooms[0];
  b.floors.push({ ...newFloor("kg", "KG", -2.5), height: 2.3, rooms: [{ ...room, id: "k" }] });
  assert.equal(groundFloor(b)?.id, "eg");
  near(groundFace(b, { u: 2, v: 2 }).o[1], -0.2);
  // a house of cellars only keeps the lowest floor
  b.floors = b.floors.filter((f) => f.id === "kg");
  assert.equal(groundFloor(b)?.id, "kg");
});

test("a field moved to another face keeps its modules (#258)", () => {
  const b = house({ type: "flat", pitch: 0, overhang: 0 });
  const face = roofFaces(b)[0];
  const f: SolarField = { ...proposeField(face, "pv"), rows: 2, cols: 4, tilt: 30 };
  const moved = moveField(face, { ...f, face: "gone" });
  assert.equal(moved.face, face.key);
  assert.equal(moved.rows, 2);
  assert.equal(moved.cols, 4);
  assert.equal(moved.tilt, 30);
  assert.ok(moved.u >= 0 && moved.v >= 0);
});

test("a field moved to a short wall keeps what fits and stays visible, walls name their room and corners (#295)", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  b.floors[0].walls = [
    { id: "g1", a: [12, 0], b: [12.92, 0], thickness: 0.2 },
    { id: "g2", a: [14, 0], b: [14.6, 0], thickness: 0.2 },
  ];
  const faces = wallFaces(b);
  const south = faces.find((w) => !w.wall?.free && faceCompass(w, 0) === "s")!;
  assert.deepEqual([south.wall?.room, south.wall?.edge], ["r", 2]);
  const f: SolarField = { ...proposeWallField(b, "w", "eg")!, cols: 4, portrait: false };
  // 0.92 m: no room for a module lying down (1.72 m), one upright module (1.13 m) overhangs a little, centred
  const short = faces.find((w) => w.wall?.free && Math.abs(w.lu - 0.92) < 1e-6)!;
  const onShort = moveField(short, f);
  assert.equal(onShort.portrait, true);
  assert.equal(onShort.cols, 1);
  assert.equal(fieldModules(short, onShort).length, 1);
  // 0.6 m: still one module
  const tiny = faces.find((w) => w.wall?.free && Math.abs(w.lu - 0.6) < 1e-6)!;
  assert.equal(fieldModules(tiny, moveField(tiny, f)).length, 1);
  // a long wall keeps its four modules lying down
  const long = moveField(south, f);
  assert.equal(long.portrait, false);
  assert.equal(fieldModules(south, long).length, 4);
});

test("a roof window belongs to the room under its middle, so the room's card shows it (#482)", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  // two rooms side by side along the ridge: left 0–5 m, right 5–10 m
  b.floors[0].rooms = [
    { id: "left", name: "L", area_id: null, points: [[0, 0], [5, 0], [5, 8], [0, 8]], floor_material: "wood" },
    { id: "right", name: "R", area_id: null, points: [[5, 0], [10, 0], [10, 8], [5, 8]], floor_material: "wood" },
  ];
  const face = roofFaces(b)[0];
  const w = { ...proposeWindow(face, "w1"), u: 1, cover: "cover.roof" };
  b.settings.roof = { ...b.settings.roof!, windows: [w] };
  const x = face.o[0] + face.eu[0] * (1 + 0.39);
  const inLeft = x < 5;
  assert.deepEqual(roofWindowsOver(b, inLeft ? "left" : "right").map((x) => x.id), ["w1"]);
  assert.deepEqual(roofWindowsOver(b, inLeft ? "right" : "left"), []);
});

test("a roof footprint kept in the settings wins over the rooms present: a card with some rooms keeps the whole roof (#997)", () => {
  const b = house({ type: "gable", pitch: 35, overhang: 0.4 });
  const whole = roofFaces(b)[1];
  // only the front half of the house shown: the roof would shrink onto it – unless the whole footprint is kept
  b.floors[0].rooms[0].points = [[0, 0], [10, 0], [10, 4], [0, 4]];
  const half = roofFaces(b)[1];
  near(half.ls, (4 + 2 * 0.64) / 2 / Math.cos((35 * Math.PI) / 180));
  b.settings = { ...b.settings, roof: { ...b.settings.roof, frame: [0, 0, 10, 8] } };
  const kept = roofFaces(b)[1];
  near(kept.lu, whole.lu);
  near(kept.ls, whole.ls);
});

test("a roof window on a flat roof lies flush, not tilted on a frame like a module (#1078)", () => {
  const b = house({ type: "flat", pitch: 0, overhang: 0.2 });
  const face = roofFaces(b).find((f) => f.flat);
  assert.ok(face);
  const c = windowCorners(face, { id: "w", face: face.key, u: 2, v: 2, w: 1.2, h: 1.5 });
  assert.ok(c);
  const ys = c.map((p) => p[1]);
  near(Math.max(...ys) - Math.min(...ys), 0);
});

test("a turned flat roof's face turns with it: fields, roof windows and fairy lights lie square to the roof (#1147)", async () => {
  const { sectionFrame } = await import("./roof-sections.ts");
  const { roofLightPoints } = await import("./viewer/snow.ts");
  const plain: RoofSection = { id: "f", x0: 0, z0: 0, x1: 10, z1: 8, shape: "flat", axis: "x", eave_a: 2.5, eave_b: 2.5, pitch_a: 0, pitch_b: 0, base: 2.5, overhang: 0 };
  const turned: RoofSection = { ...plain, rotation: 30, pivot: [5, 4] };
  const corners = (s: RoofSection) => {
    const face = roofFaces(house({ type: "custom", pitch: 30, overhang: 0, sections: [s] })).find((f) => f.flat)!;
    const at = (u: number, v: number) => [face.o[0] + face.eu[0] * u + face.es[0] * v, face.o[2] + face.eu[2] * u + face.es[2] * v];
    return { face, pts: [at(0, 0), at(face.lu, 0), at(face.lu, face.ls), at(0, face.ls)] };
  };
  // not turned: the same face as before
  const a = corners(plain);
  assert.deepEqual(a.face.o, [0, 2.75, 0]);
  assert.deepEqual(a.face.eu, [1, 0, 0]);
  // turned: its corners are the turned roof's corners, its size the roof's own
  const b = corners(turned);
  near(b.face.lu, 10);
  near(b.face.ls, 8);
  const fr = sectionFrame(turned);
  const want = [fr.at(0, 0), fr.at(10, 0), fr.at(10, 8), fr.at(0, 8)];
  for (const p of b.pts) assert.ok(want.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9), `corner ${p} not on the turned roof`);
  near(b.face.n[1], 1);
  // the fairy lights run along the turned rim: each bulb within 6 cm of one of its edges
  const bulbs = roofLightPoints([b.face], 0, false, true)!;
  const dist = (p: number[], q: number[], r: number[]) => {
    const [dx, dz] = [r[0] - q[0], r[1] - q[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(p[0] - q[0] - dx * t, p[1] - q[1] - dz * t);
  };
  for (let i = 0; i < bulbs.positions.length; i += 3) {
    const p = [bulbs.positions[i], bulbs.positions[i + 2]];
    const d = Math.min(...want.map((q, k) => dist(p, q, want[(k + 1) % 4])));
    assert.ok(d < 0.06, `bulb ${p} is ${d} m off the rim`);
  }
});

test("fairy lights stop where a roof runs under another: no chain inside the main roof behind a cross gable (#1315)", async () => {
  const { roofLightPoints } = await import("./viewer/snow.ts");
  const main: RoofSection = { id: "m", x0: 0, z0: 0, x1: 10, z1: 8, shape: "gable", axis: "x", eave_a: 3, eave_b: 3, pitch_a: 40, pitch_b: 40, base: 3, overhang: 0 };
  const wing: RoofSection = { id: "w", x0: 3, z0: -3, x1: 6, z1: 4, shape: "gable", axis: "z", eave_a: 3, eave_b: 3, pitch_a: 40, pitch_b: 40, base: 3, overhang: 0 };
  const faces = roofFaces(house({ type: "custom", pitch: 40, overhang: 0, sections: [main, wing] }));
  const mine = faces.filter((f) => f.section === "w");
  const others = faces.filter((f) => f.section !== "w");
  assert.ok(mine.length && others.length);
  const deep = (b: { positions: Float32Array }) => {
    let n = 0;
    for (let i = 0; i < b.positions.length; i += 3) if (b.positions[i + 2] > 1.8) n++;
    return n;
  };
  // on its own the wing is lit all the way back; beside the main roof only as far as it shows above the slope
  assert.ok(deep(roofLightPoints(mine, 0, false, true)!) > 10);
  assert.equal(deep(roofLightPoints(mine, 0, false, true, others)!), 0);
  // in front of the main roof nothing is lost
  const front = (b: { positions: Float32Array }) => b.positions.filter((_, i) => i % 3 === 2 && b.positions[i] < 0).length;
  assert.equal(front(roofLightPoints(mine, 0, false, true, others)!), front(roofLightPoints(mine, 0, false, true)!));
});

test("fairy lights against the whole roof: a dormer's edges inside the roof it sits on stay dark, its own and the main roof's stay lit (#1315)", async () => {
  const { roofLightPoints } = await import("./viewer/snow.ts");
  const main: RoofSection = { id: "m", x0: 0, z0: 0, x1: 10, z1: 8, shape: "gable", axis: "x", eave_a: 2.5, eave_b: 2.5, pitch_a: 40, pitch_b: 40, base: 2.5, overhang: 0.4 };
  // drawn deep into the slope, as the reporter's: its ridge meets the slope well before its rear end
  const dormer: RoofSection = { id: "d", x0: 2, x1: 4, z0: 4.5, z1: 8, shape: "gable", axis: "z", eave_a: 3.2, eave_b: 3.2, pitch_a: 35, pitch_b: 35, base: 3.2, dormer: true };
  const b = house({ type: "custom", pitch: 40, overhang: 0.4, sections: [main, dormer] });
  const faces = roofFaces(b);
  // a dormer rides in one part with the roof it sits on: the viewer has to weigh each face against the whole roof,
  // the other parts' faces alone left the dormer's rear lit inside the slope
  const { buildRoof } = await import("./viewer/roof.ts");
  assert.deepEqual(buildRoof(b).map((g) => g.sections), [["m", "d"]]);
  const pts = (r: { positions: Float32Array } | null) => {
    const out: number[][] = [];
    for (let i = 0; r && i < r.positions.length; i += 3) out.push([r.positions[i], r.positions[i + 1], r.positions[i + 2]]);
    return out;
  };
  // the main slope's top surface over a point of the front side (z > 4)
  const mainA = faces.find((f) => f.section === "m" && f.facing[1] > 0)!;
  const slope = (z: number) => {
    const dz = z - mainA.o[2];
    return mainA.o[1] + (mainA.es[1] * dz) / mainA.es[2];
  };
  const own = faces.filter((f) => f.section === "d");
  const alone = pts(roofLightPoints(own, 0, false, true));
  // the viewer gives the whole roof, the dormer's own faces among them: those must not hide its edges
  const lit = pts(roofLightPoints(own, 0, false, true, faces));
  assert.ok(alone.some((p) => p[1] < slope(p[2]) - 0.3), "the dormer alone runs on inside the slope");
  assert.ok(lit.length > 10 && lit.length < alone.length);
  for (const p of lit) assert.ok(p[1] > slope(p[2]) - 0.15, `bulb ${p} lies inside the main roof`);
  // its front (the gable over the eave) keeps every bulb
  const front = (q: number[][]) => q.filter((p) => p[2] > 7.9).length;
  assert.equal(front(lit), front(alone));
  // the main roof's own chain is the same with the dormer about or without it
  const mainFaces = faces.filter((f) => f.section === "m");
  assert.equal(pts(roofLightPoints(mainFaces, 0, false, true, faces)).length, pts(roofLightPoints(mainFaces, 0, false, true)).length);
});

test("a flat roof with the floor's outline taken over is lit along that outline, not round the box about it (#1390)", async () => {
  const { roofLightPoints } = await import("./viewer/snow.ts");
  const { offsetPolygon, polygonBox } = await import("./roof-sections.ts");
  const { pointInPolygon } = await import("./model.ts");
  // a garage 9 m wide at the back and 10 m at the front: the right side slants
  const outline: [number, number][] = [[0, 0], [9, 0], [10, 8.5], [0, 8.5]];
  const sec: RoofSection = { id: "g", ...polygonBox(outline), points: outline, shape: "flat", axis: "x", eave_a: 2.5, eave_b: 2.5, pitch_a: 0, pitch_b: 0, base: 2.5, overhang: 0.3 };
  const faces = roofFaces(house({ type: "custom", pitch: 30, overhang: 0.3, sections: [sec] }));
  assert.equal(faces.length, 1);
  assert.equal(faces[0].rim?.length, 4);
  const bulbs = roofLightPoints(faces, 0, false, true, faces)!;
  const grown = offsetPolygon(outline, 0.3 + 0.08);
  const inner = offsetPolygon(outline, 0.3 - 0.08);
  let n = 0;
  for (let i = 0; i < bulbs.positions.length; i += 3) {
    const p: [number, number] = [bulbs.positions[i], bulbs.positions[i + 2]];
    // just outside the roof's own edge: inside the outline grown a little, outside the one shrunk a little
    assert.ok(pointInPolygon(p, grown) && !pointInPolygon(p, inner), `bulb ${p} is off the roof's edge`);
    n++;
  }
  // all the way round (about 37 m of edge, a bulb every 25 cm)
  assert.ok(n > 130, `${n} bulbs`);
  // a plain flat section keeps its rectangle and no outline
  const plain = roofFaces(house({ type: "custom", pitch: 30, overhang: 0.3, sections: [{ ...sec, points: null }] }));
  assert.equal(plain[0].rim, undefined);
});

test("a field from elsewhere stays within 40 rows of 60 modules (a huge one overflowed the editor's stack)", () => {
  assert.deepEqual(rowCounts({ rows: 2, cols: 3, layout: null }), [3, 3]);
  const huge = rowCounts({ rows: 100000, cols: 100000, layout: null });
  assert.equal(huge.length, 40);
  assert.equal(Math.max(...huge), 60);
  assert.deepEqual(rowCounts({ rows: Number.NaN, cols: Number.NaN, layout: null }), [1]);
  assert.equal(rowCounts({ rows: 1, cols: 1, layout: Array(500).fill(9999) }).length, 40);
});
