import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding, newFloor, ROOF_SHAPES, type Room, type RoofSection, type SolarField, type Vec2 } from "./model.ts";
import { onSection, sectionTurn, turnPoint, turnSectionAbout, coversIn, crossAsWing, cutHole, cutUnder, dormerHole, dormerHoles, dormerParent, sectionsCut, turnedDormer, floorOutline, lineOutside, sectionCovers, sectionEnds, sectionUV, wingJunction, wingSection, offsetPolygon, polygonBox, proposeDormer, ridgeHeight, roofRider, roofSectionsFromRooms, roofToSections, roofUnderAt, sectionFrame, sectionGeometry, sectionHeightAt, sectionOverhang, sectionPolygon, sectionProfile, wallTopUnder } from "./roof-sections.ts";
import { buildRoof } from "./viewer/roof.ts";
import { fieldFace, fieldModules, roofFaces, roofToSectionsKeeping, windowAsField } from "./solar.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const rect = (id: string, x0: number, z0: number, x1: number, z1: number): Room => ({ id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], floor_material: "wood" });
const section = (patch: Partial<RoofSection> = {}): RoofSection => ({
  id: "s",
  x0: 0,
  z0: 0,
  x1: 12,
  z1: 8,
  shape: "gable",
  axis: "x",
  eave_a: 3,
  eave_b: 3,
  pitch_a: 45,
  pitch_b: 45,
  base: 3,
  ...patch,
});

test("a symmetric gable has its ridge in the middle, half the width up", () => {
  const p = sectionProfile(section());
  near(p.vr, 4);
  near(p.rh, 7);
  near(p.y(0), 3);
  near(p.y(8), 3);
  // beyond the wall (the overhang) the slope goes on down
  near(p.y(-0.5), 2.5);
});

test("a lower eave on one side (a catslide) moves the ridge and keeps both slopes", () => {
  // side b reaches 2 m lower at the same pitch: the ridge moves 1 m towards side a
  const p = sectionProfile(section({ eave_b: 1 }));
  near(p.vr, 3);
  near(p.rh, 6);
  near(p.y(8), 1);
  near(ridgeHeight(section({ eave_b: 1 })), 6);
});

test("a pent roof rises from side a to its high edge at side b, a flat roof stays at its eave", () => {
  const pent = sectionProfile(section({ shape: "pent", pitch_a: 20 }));
  near(pent.vr, 8);
  near(pent.rh, 3 + 8 * Math.tan((20 * Math.PI) / 180));
  near(sectionProfile(section({ shape: "flat" })).rh, 3);
});

test("the frame runs u along the ridge and v across from side a", () => {
  const fx = sectionFrame(section());
  assert.deepEqual([fx.u0, fx.u1, fx.w], [0, 12, 8]);
  assert.deepEqual(fx.at(2, 1), [2, 1]);
  const fz = sectionFrame(section({ axis: "z" }));
  assert.deepEqual([fz.u0, fz.u1, fz.w], [0, 8, 12]);
  assert.deepEqual(fz.at(2, 1), [1, 2]);
});

test("sections proposed from an L-shaped house and a single-storey part", () => {
  const b = emptyBuilding();
  b.settings.wall_exterior = 0.25;
  // ground floor: an L (barn 16 × 10, living wing 8 × 10 at a right angle); upper floor over the wing only
  b.floors = [
    { ...newFloor("eg", "EG", 0), rooms: [rect("barn", 0, 0, 16, 10), rect("wing", 0, 10, 8, 20)] },
    { ...newFloor("og", "OG", 2.75), rooms: [rect("up", 0, 10, 8, 20)] },
  ];
  const s = roofSectionsFromRooms(b);
  assert.equal(s.length, 2);
  // the upper floor first: the wing, ridge along its long side (z), eaves on its walls
  assert.deepEqual([s[0].x0, s[0].z0, s[0].x1, s[0].z1, s[0].axis], [-0.25, 9.75, 8.25, 20.25, "z"]);
  near(s[0].eave_a, 2.75 + 2.5);
  // the ground floor: only the barn is left uncovered
  assert.deepEqual([s[1].x0, s[1].z0, s[1].x1, s[1].z1, s[1].axis], [-0.25, -0.25, 16.25, 10.25, "x"]);
  near(s[1].base, 2.5);
  // a custom roof is drawn in parts per floor
  b.settings.roof = { type: "custom", pitch: 40, overhang: 0.4, sections: s };
  const parts = buildRoof(b);
  assert.deepEqual(parts.map((p) => p.floor.id).sort(), ["eg", "og"]);
  assert.ok(parts.every((p) => p.solid.count > 0));
});

test("every shape builds geometry", () => {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), rooms: [rect("a", 0, 0, 12, 8)] }];
  for (const shape of ROOF_SHAPES) {
    b.settings.roof = { type: "custom", pitch: 40, overhang: 0.4, sections: [section({ shape, base: 2.5, eave_a: 2.5, eave_b: 2.5 })] };
    const [part] = buildRoof(b);
    assert.ok(part.solid.count > 0, shape);
    // nothing reaches higher than the ridge, or the high edge of a pent roof over its overhang (plus a flat roof's thickness)
    const sec = section({ shape, eave_a: 2.5, eave_b: 2.5 });
    const top = Math.max(ridgeHeight(sec), sectionProfile(sec).y(8 + 0.4));
    const ys = part.solid.p.filter((_, i) => i % 3 === 1);
    // a parapet roof carries its 0.4 m wall ring on the slab
    assert.ok(Math.max(...ys) <= top + (shape === "parapet" ? 0.66 : 0.26), shape);
  }
});

test("a lean-to has no overhang where it meets the taller house, and sits on the walls below", () => {
  const b = emptyBuilding();
  // a two-storey house (0..10) and a single-storey garage beside it (10..14)
  b.floors = [
    { ...newFloor("eg", "EG", 0), rooms: [rect("house", 0, 0, 10, 8), rect("garage", 10, 0, 14, 6)] },
    { ...newFloor("og", "OG", 2.75), rooms: [rect("up", 0, 0, 10, 8)] },
  ];
  near(wallTopUnder(b, 10, 0, 14, 6)!, 2.5);
  near(wallTopUnder(b, 0, 0, 10, 8)!, 2.75 + 2.5);
  // pent roof on the garage, ridge along z, side a at x = 10 (the house)
  const lean = section({ x0: 10, z0: 0, x1: 14, z1: 6, shape: "pent", axis: "z", flip: true, eave_a: 2.5, eave_b: 2.5, base: 2.5 });
  const o = sectionOverhang(b, lean, 0.4);
  // flipped: side a is at x = 14 (open), side b at x = 10 against the house
  assert.deepEqual([o.a, o.b, o.u0, o.u1], [0.4, 0, 0.4, 0.4]);
});

test("a canopy over a terrace draws see-through panels and posts instead of walls", () => {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), rooms: [rect("house", 0, 0, 10, 8)] }];
  // a terrace roof in front of the house, rising to the house wall (side b at z = 8 … flipped: a = z 11)
  const canopy = section({ x0: 2, z0: 8, x1: 8, z1: 11, shape: "pent", axis: "x", flip: true, eave_a: 2.4, eave_b: 2.4, pitch_a: 6, pitch_b: 6, base: 2.4, open: true });
  b.settings.roof = { type: "custom", pitch: 35, overhang: 0.4, sections: [canopy] };
  const [part] = buildRoof(b);
  assert.ok(part.glass.count > 0, "see-through panels");
  // the posts reach down to the ground
  const ys = part.solid.p.filter((_, i) => i % 3 === 1);
  near(Math.min(...ys), 0);
  // the side at the house wall has no overhang
  assert.equal(sectionOverhang(b, canopy, 0.15).b, 0);
});

/** A two-storey house 10 × 8 with thick outer walls, and a terrace roof against its wall at z = 8 (side b). */
function terraceCase(ext: number) {
  const b = emptyBuilding();
  b.settings.wall_exterior = ext;
  b.floors = [
    { ...newFloor("eg", "EG", 0), height: 2.6, rooms: [rect("house", 0, 0, 10, 8)] },
    { ...newFloor("dg", "DG", 2.8), height: 2.5, rooms: [rect("up", 0, 0, 10, 8)] },
  ];
  const canopy = (z0: number, patch: Partial<RoofSection> = {}) =>
    section({ x0: 2, z0, x1: 8, z1: z0 + 3, shape: "pent", axis: "x", flip: true, eave_a: 2.4, eave_b: 2.4, pitch_a: 6, pitch_b: 6, base: 2.4, open: true, ...patch });
  return { b, canopy };
}

test("a terrace roof against the outer face of a thick wall has no overhang into the house (#863)", () => {
  for (const ext of [0.24, 0.365, 0.42, 0.5]) {
    const { b, canopy } = terraceCase(ext);
    // drawn at the room's corners (into the wall), flush with the outer wall face, or a little short of it
    for (const z0 of [8, 8 + ext, 8 + ext + 0.1, 8 + ext + 0.25]) {
      const o = sectionOverhang(b, canopy(z0), 0.15);
      assert.deepEqual([o.a, o.b, o.u0, o.u1], [0.15, 0, 0.15, 0.15], `wall ${ext}, edge at z ${z0}`);
    }
    // on the walls of the ground floor too (a terrace drawn as a room: the roof sits at its wall tops)
    assert.equal(sectionOverhang(b, canopy(8 + ext, { base: 2.6, eave_a: 2.6, eave_b: 2.6 }), 0.15).b, 0, `wall ${ext} on the walls`);
    // a carport a metre away from the house keeps its overhang all round
    assert.equal(sectionOverhang(b, canopy(8 + ext + 1), 0.15).b, 0.15, `wall ${ext} free`);
  }
});

test("a roof over its own floor keeps its overhang beside thick walls (#863)", () => {
  for (const ext of [0.24, 0.5]) {
    const { b } = terraceCase(ext);
    // the attic roof starts below the top floor's ceiling (knee walls): that floor is "taller", but the roof stands over it
    const attic = (x0: number, z0: number, x1: number, z1: number) => section({ x0, z0, x1, z1, eave_a: 3.8, eave_b: 3.8, base: 3.8 });
    for (const s of [attic(-ext, -ext, 10 + ext, 8 + ext), attic(0, 0, 10, 8), attic(-ext + 0.03, -ext + 0.03, 10 + ext - 0.03, 8 + ext - 0.03)]) {
      const o = sectionOverhang(b, s, 0.4);
      assert.deepEqual([o.a, o.b, o.u0, o.u1], [0.4, 0.4, 0.4, 0.4], `wall ${ext}, ${s.x0}`);
    }
  }
});

test("a turned terrace roof finds the turned house's wall as well (#863)", () => {
  const { b, canopy } = terraceCase(0.42);
  // the house and its terrace roof, both turned 30° about the house's corner
  const flat = canopy(8.42);
  const turned = { ...flat, rotation: 30, pivot: [0, 0] as [number, number] };
  const t = sectionTurn(turned);
  for (const f of b.floors) for (const r of f.rooms) r.points = r.points.map((p) => turnPoint(t, p));
  const o = sectionOverhang(b, turned, 0.15);
  assert.deepEqual([o.a, o.b, o.u0, o.u1], [0.15, 0, 0.15, 0.15]);
});

test("an overhang set per side wins over the automatic one; unset sides stay automatic (#863)", () => {
  const { b, canopy } = terraceCase(0.24);
  const auto = sectionOverhang(b, canopy(8.24), 0.15);
  assert.deepEqual([auto.a, auto.b, auto.u0, auto.u1], [0.15, 0, 0.15, 0.15]);
  // a deeper overhang at the front, none at one end, the rest automatic (the house side stays at 0)
  const o = sectionOverhang(b, canopy(8.24, { overhang_sides: [0.6, null, 0, null] }), 0.15);
  assert.deepEqual([o.a, o.b, o.u0, o.u1], [0.6, 0, 0, 0.15]);
  // set by hand, even the house side gets one
  assert.equal(sectionOverhang(b, canopy(8.24, { overhang_sides: [null, 0.3, null, null] }), 0.15).b, 0.3);
  // the viewer and the solar faces take it from there: the roof reaches 0.6 m beyond its front edge
  b.settings.roof = { type: "custom", pitch: 35, overhang: 0.4, sections: [canopy(8.24, { overhang_sides: [0.6, null, null, null] })] };
  const zs = buildRoof(b)[0].glass.p.filter((_, i) => i % 3 === 2);
  near(Math.max(...zs), 8.24 + 3 + 0.6, 0.02);
});

test("a flat roof as a free shape: the floor's outline, grown by the wall thickness, covers the rooms only", () => {
  // an L-shaped floor: a 8×6 house with a 4×4 wing
  const outline = floorOutline([rect("a", 0, 0, 8, 6), rect("b", 8, 0, 12, 4)], [], 0.24, 0.12)!;
  assert.ok(outline, "an outline");
  assert.equal(outline.length, 6, "six corners, none in the middle of a straight run");
  const box = polygonBox(outline);
  near(box.x0, -0.24);
  near(box.z0, -0.24);
  near(box.x1, 12.24);
  near(box.z1, 6.24);
  // the inner corner of the L lies at (8, 4): grown outwards it moves to (8.24, 4.24)
  assert.ok(outline.some(([x, z]) => Math.abs(x - 8.24) < 1e-6 && Math.abs(z - 4.24) < 1e-6), "inner corner");
  // a section with that shape covers the house but not the empty corner of its bounding box
  const sec = section({ shape: "flat", eave_a: 5.3, eave_b: 5.3, base: 5.3, points: outline, ...box });
  const b = { settings: { roof: { type: "custom" as const, pitch: 35, overhang: 0.4, sections: [sec] } } };
  assert.ok(roofUnderAt(b, 4, 3) !== null, "over the house");
  assert.equal(roofUnderAt(b, 11, 5.5), null, "not over the empty corner");
  // the overhang grows the polygon all round
  const grown = sectionPolygon(sec, 0.4);
  near(polygonBox(grown).x1, 12.64);
  // offsetPolygon keeps the orientation and grows a square by d on every side
  const sq = offsetPolygon([[0, 0], [2, 0], [2, 2], [0, 2]], 0.5);
  near(polygonBox(sq).x0, -0.5);
  near(polygonBox(sq).z1, 2.5);
});

test("pyramid, half-hip and mansard: apex, shortened ridge and broken slopes; the planes know the hipped ends", () => {
  const ov = { u0: 0, u1: 0, a: 0, b: 0 };
  // a 12 × 8 section, 40° both sides: the ridge is 4 m in from each eave
  const pyramid = sectionGeometry(section({ shape: "pyramid", pitch_a: 40, pitch_b: 40 }), ov);
  assert.equal(pyramid.faces.length, 4);
  assert.ok(pyramid.ridges.every(([, q]) => Math.abs(q[0] - 6) < 1e-9 && Math.abs(q[1] - 4) < 1e-9), "all hips meet at the centre");
  const gable = sectionGeometry(section({ shape: "gable", pitch_a: 40, pitch_b: 40 }), ov);
  const half = sectionGeometry(section({ shape: "halfhip", pitch_a: 40, pitch_b: 40 }), ov);
  const ridgeLen = (g: ReturnType<typeof sectionGeometry>) => Math.abs(g.ridges[0][1][0] - g.ridges[0][0][0]);
  assert.ok(ridgeLen(half) < ridgeLen(gable) && ridgeLen(half) > 6, "the half-hip ridge is shorter but keeps most of its length");
  assert.ok(half.gable && half.gable.length === 4, "the gable wall ends under the hip");
  // under the hipped end the roof is lower than the profile across says
  const prof = sectionProfile(section({ shape: "halfhip", pitch_a: 40, pitch_b: 40 }));
  const atEnd = sectionHeightAt(half, 0.2, 4)!;
  assert.ok(atEnd < prof.rh - 0.5, `hipped end ${atEnd} below the ridge ${prof.rh}`);
  near(sectionHeightAt(half, 6, 4)!, prof.rh);
  const mansard = sectionGeometry(section({ shape: "mansard", pitch_a: 70, pitch_b: 70 }), ov);
  assert.equal(mansard.faces.length, 4, "two slopes a side");
  const mp = sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70 }));
  // steep at the eave, flatter above the break
  assert.ok(mp.y(0.5) - mp.y(0) > mp.y(3.5) - mp.y(3), "the lower slope is the steep one");
  near(mp.y(mp.vr), mp.rh);
  // the parapet roof is flat
  near(sectionProfile(section({ shape: "parapet", eave_a: 3, eave_b: 3 })).y(5), 3);
});

test("a mansard's upper slope is 30° unless set; a steeper one lifts the ridge, the break stays (#1183)", () => {
  const ov = { u0: 0, u1: 0, a: 0, b: 0 };
  const t = (deg: number) => Math.tan((deg * Math.PI) / 180);
  // 8 m wide, eaves 3 m, 70° below: the break 2.4 m up, 2.4 / tan 70° in from each eave; the ridge in the middle
  const vl = 2.4 / t(70);
  const base = sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70 }));
  near(base.vr, 4);
  near(base.rh, 5.4 + (4 - vl) * t(30));
  near(base.y(vl), 5.4);
  // no field, null and an explicit 30° draw the same roof as before
  for (const pitch_upper of [null, undefined, 30]) {
    const p = sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, pitch_upper }));
    near(p.rh, base.rh);
    for (const v of [0, 0.5, vl, 2, 4, 6, 7.5, 8]) near(p.y(v), base.y(v));
  }
  // 45° above: the break stays where it was, the ridge rises
  const steep = sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, pitch_upper: 45 }));
  near(steep.vr, 4);
  near(steep.rh, 5.4 + (4 - vl));
  assert.ok(steep.rh > base.rh + 1, "a steeper upper slope gives a higher ridge");
  near(steep.y(vl), 5.4);
  near(steep.y(8 - vl), 5.4);
  near(steep.y(0.5), base.y(0.5));
  // the planes follow: the ridge line and the height in the middle of the roof
  const g = sectionGeometry(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, pitch_upper: 45 }), ov);
  near(g.ridges[0][0][2], steep.rh);
  near(sectionHeightAt(g, 6, 4)!, steep.rh);
  near(sectionHeightAt(g, 6, 3)!, steep.y(3));
  assert.ok(g.gable && Math.abs(Math.max(...g.gable.map((q) => q[1])) - steep.rh) < 1e-6, "the gable wall reaches the new ridge");
  // flatter than before lowers it; out of range is kept in 5 … 60
  assert.ok(sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, pitch_upper: 15 })).rh < base.rh);
  near(sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, pitch_upper: 89 })).rh, 5.4 + (4 - vl) * t(60));
  near(sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, pitch_upper: 0 })).rh, 5.4 + (4 - vl) * t(5));
  // uneven eaves: the upper slopes still meet at one ridge, at the same height from both sides
  const uneven = sectionProfile(section({ shape: "mansard", pitch_a: 70, pitch_b: 70, eave_b: 2.5, pitch_upper: 50 }));
  near(uneven.y(uneven.vr - 1e-9), uneven.y(uneven.vr + 1e-9), 1e-6);
  near(uneven.y(uneven.vr), uneven.rh);
  // other shapes ignore the field
  near(sectionProfile(section({ pitch_upper: 60 })).rh, sectionProfile(section()).rh);
});

test("a dormer sits on a side of its section, opens the slope under it and lifts the ceiling there", () => {
  // the 12 × 8 gable, ridge along x, eaves 2.5 m, 45°: a dormer on side a (the low-z side)
  const parent = section({ eave_a: 2.5, eave_b: 2.5, base: 2.5 });
  const d = proposeDormer(parent, "a", "d");
  assert.ok(d.dormer && d.axis === "z" && d.shape === "gable");
  near(d.x1 - d.x0, 2);
  near(d.z0, 0, 1e-6);
  near(d.eave_a, 3.9);
  // its ridge (3.9 + tan35) meets the 45° slope that far in
  const ridge = 3.9 + Math.tan((35 * Math.PI) / 180);
  near(d.z1, Math.round((ridge - 2.5) * 100) / 100, 0.011);
  assert.equal(dormerParent([parent, d], d), parent);
  const hole = dormerHole(parent, d)!;
  near(hole.u0, 5);
  near(hole.u1, 7);
  near(hole.v0, 0);
  // the slope with the hole falls into pieces around it, none of them over the hole
  const geom = sectionGeometry(parent, { u0: 0, u1: 0, a: 0, b: 0 });
  const pieces = cutHole(geom.faces[0], hole);
  assert.ok(pieces.length >= 3, `${pieces.length} pieces`);
  assert.ok(pieces.every((p) => !p.some(([u, v]) => u > hole.u0 + 0.01 && u < hole.u1 - 0.01 && v > hole.v0 + 0.01 && v < hole.v1 - 0.01)), "no corner inside the hole");
  // the opening under the dormer is the dormer's full width at the front and narrows towards the rear (the valleys)
  const strips = dormerHoles(parent, d);
  assert.ok(strips.length >= 3, `${strips.length} strips`);
  const width = (h: { u0: number; u1: number }) => h.u1 - h.u0;
  assert.ok(width(strips[0]) > 1.9, `front strip ${width(strips[0])}`);
  assert.ok(width(strips[strips.length - 1]) < width(strips[0]) - 0.3, "narrower at the rear");
  // under the dormer the ceiling is the dormer's roof, beside it the slope
  const b = { settings: { roof: { type: "custom" as const, pitch: 35, overhang: 0, sections: [parent, d] } } };
  const underDormer = roofUnderAt(b, 6, 0.5)!;
  const beside = roofUnderAt(b, 3, 0.5)!;
  assert.ok(underDormer > beside + 0.5, `dormer ${underDormer} above slope ${beside}`);
});

test("a roof drawn over an upper floor with a hole in its middle sits on the upper floor (#166)", async () => {
  const { wallTopUnder, sectionFloor } = await import("./roof-sections.ts");
  const { emptyBuilding, newFloor } = await import("./model.ts");
  const b = emptyBuilding();
  const room = (id: string, x0: number, z0: number, x1: number, z1: number) => ({ id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as [number, number][], floor_material: "wood" as const });
  // ground floor 10 × 8; the upper floor has two rooms left and right, a stairwell gap in the middle
  b.floors = [
    { ...newFloor("eg", "EG", 0), height: 2.5, rooms: [room("a", 0, 0, 10, 8)] },
    { ...newFloor("og", "OG", 2.75), height: 2.5, rooms: [room("l", 0, 0, 4, 8), room("r", 6, 0, 10, 8)] },
  ];
  const top = wallTopUnder(b, 0, 0, 10, 8);
  assert.equal(top, 5.25);
  assert.equal(sectionFloor(b, { base: top! })?.id, "og");
});

test("in a split-level house each roof sits on the floor under it, not on the highest one beside it (#1097)", async () => {
  const { sectionFloor } = await import("./roof-sections.ts");
  const { emptyBuilding, newFloor } = await import("./model.ts");
  const b = emptyBuilding();
  const room = (id: string, x0: number, z0: number, x1: number, z1: number) => ({ id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as [number, number][], floor_material: "wood" as const });
  // two halves on a slope, half a storey apart: west 0–6 (granny flat, ground floor), east 6–12 (basement, upper floor)
  b.floors = [
    { ...newFloor("flat", "Flat", -2.6), height: 2.58, rooms: [room("w1", 0, 0, 6, 8)] },
    { ...newFloor("ug", "UG", -1.387), height: 2.58, rooms: [room("e1", 6, 0, 12, 8)] },
    { ...newFloor("eg", "EG", 0), height: 2.6, rooms: [room("w2", 0, 0, 6, 8)] },
    { ...newFloor("og", "OG", 1.213), height: 2.81, rooms: [room("e2", 6, 0, 12, 8)] },
  ];
  const west = { base: 2.6, x0: -0.24, z0: -0.24, x1: 6, z1: 8.24 };
  const east = { base: 4.02, x0: 6, z0: -0.24, x1: 12.24, z1: 8.24 };
  assert.equal(sectionFloor(b, west)?.id, "eg");
  assert.equal(sectionFloor(b, east)?.id, "og");
  // without its rectangle: the highest floor below, as before
  assert.equal(sectionFloor(b, { base: 2.6 })?.id, "og");
});

test("pulled apart, a roof rides with the loft under its slopes, a garage roof with its own floor (#202, D207)", () => {
  const b = emptyBuilding();
  b.floors = [
    { ...newFloor("eg", "EG", 0), height: 2.5, rooms: [rect("a", 0, 0, 12, 8), rect("g", 13, 0, 17, 6)] },
    { ...newFloor("og", "OG", 2.5), height: 2.5, rooms: [rect("b", 0, 0, 12, 8)] },
    { ...newFloor("sb", "Spitzboden", 5.3), height: 2, rooms: [rect("c", 3, 2, 9, 6)] },
  ];
  // the main roof stands on the OG (ridge 9 m), the loft lies under it; a dormer sits in its slope
  const main = section({ id: "main", base: 5, eave_a: 5, eave_b: 5 });
  const dormer = section({ id: "d", x0: 4, z0: 0, x1: 6, z1: 2, axis: "z", base: 5.5, eave_a: 6.5, eave_b: 6.5, pitch_a: 30, pitch_b: 30, dormer: true });
  const garage = section({ id: "gar", x0: 13, z0: 0, x1: 17, z1: 6, base: 2.5, eave_a: 2.5, eave_b: 2.5, pitch_a: 20, pitch_b: 20 });
  b.settings.roof = { type: "custom", pitch: 45, overhang: 0, sections: [main, dormer, garage] };
  const og = b.floors[1];
  assert.equal(roofRider(b, og, ["main"]), "sb");
  assert.equal(roofRider(b, og, ["d"]), "sb");
  assert.equal(roofRider(b, b.floors[0], ["gar"]), "eg");
});

test("a gable, hip or half-hip section may end differently at each end; without a choice it is as before (#466)", () => {
  const ov = { u0: 0.4, u1: 0.4, a: 0.4, b: 0.4 };
  // no end set: exactly the old geometry of each shape
  for (const shape of ["gable", "hip", "halfhip"] as const) {
    const plain = sectionGeometry(section({ shape }), ov);
    const same = sectionGeometry(section({ shape, end_u0: shape, end_u1: null }), ov);
    assert.deepEqual(same, plain, shape);
    assert.deepEqual(sectionEnds(section({ shape })), [shape, shape]);
  }
  assert.equal(sectionEnds(section({ shape: "pyramid", end_u0: "hip" })), null);
  // a hip at the left end only: three planes, the hip's ridge starts 4 m in (45°, 8 m deep), a gable wall on the right
  const one = sectionGeometry(section({ end_u0: "hip" }), ov);
  assert.equal(one.faces.length, 3);
  near(one.ridges[0][0][0], 4);
  near(one.ridges[0][1][0], 12 + 0.4);
  assert.equal(one.gables[0], null);
  assert.ok(one.gables[1] && one.gables[1].length === 3);
  // under the hipped end the roof comes down, at the gable end it keeps the full height
  near(sectionHeightAt(one, 0.5, 4)!, 3.5);
  near(sectionHeightAt(one, 11.5, 4)!, 7);
  // a hip shape with a half-hip on the right
  const mixed = sectionGeometry(section({ shape: "hip", end_u1: "halfhip" }), ov);
  assert.equal(mixed.faces.length, 4);
  assert.ok(mixed.gables[1] && mixed.gables[1].length === 4, "the half-hip's wall ends under its hip");
});

/** An L: a main roof along x (12 × 8, its ridge at z = 4) and a lower wing along z running into its slope (#605). */
const main = section({ id: "main", x0: -0.24, z0: -0.24, x1: 12.24, z1: 8.24, eave_a: 2.75, eave_b: 2.75, pitch_a: 40, pitch_b: 40, base: 2.75 });
const wing = section({ id: "wing", x0: 5.76, z0: 7.76, x1: 11.24, z1: 14.24, shape: "halfhip", axis: "z", eave_a: 2.75, eave_b: 2.75, pitch_a: 40, pitch_b: 40, base: 2.75 });

test("a wing running into the slope of a higher roof reaches on to its ridge line and is cut off where it goes under it (#605)", () => {
  const all = [main, wing];
  const j = wingJunction(all, wing);
  assert.ok(j && j.host === main && j.end === 0, "the wing's top end meets the main roof");
  assert.equal(wingJunction(all, main), null);
  // a section on its own, and a dormer, are no wings
  assert.equal(wingJunction([main], main), null);
  assert.equal(wingJunction([main, { ...wing, dormer: true }], { ...wing, dormer: true }), null);
  // drawn on to the ridge line (z = 4), a gable at that end, the half-hip at its free end
  const drawn = wingSection(wing, j!);
  near(drawn.z0, 4);
  near(drawn.z1, 14.24);
  assert.deepEqual(sectionEnds(drawn), ["gable", "halfhip"]);
  // what is left of the wing lies nowhere under the main roof's planes
  const ov = { u0: 0, u1: 0.4, a: 0.4, b: 0.4 };
  const mainGeo = sectionGeometry(main, { u0: 0.4, u1: 0.4, a: 0.4, b: 0.4 });
  const covers = coversIn(drawn, sectionCovers(main, mainGeo.faces));
  const pieces = sectionGeometry(drawn, ov).faces.flatMap((f) => cutUnder(f, covers));
  const fr = sectionFrame(drawn);
  for (const piece of pieces) {
    const cu = piece.reduce((a, q) => a + q[0], 0) / piece.length;
    const cv = piece.reduce((a, q) => a + q[1], 0) / piece.length;
    const cy = piece.reduce((a, q) => a + q[2], 0) / piece.length;
    const [x, z] = fr.at(cu, cv);
    // over the main roof's walls (under its overhang only its slab counts)
    if (z > 8.24) continue;
    const [mu, mv] = sectionUV(main, x, z);
    const roof = sectionHeightAt(mainGeo, mu, mv);
    assert.ok(roof === null || cy >= roof - 0.15, `a wing piece at ${x.toFixed(2)}, ${z.toFixed(2)} lies ${(roof! - cy).toFixed(2)} m under the main roof`);
  }
  // its ridge ends where it meets the main slope: 5.05 m high, the main slope reaches that 1.5 m in from the ridge
  const ridge = sectionGeometry(drawn, ov).ridges[0];
  const kept = lineOutside(ridge[0], ridge[1], covers);
  assert.equal(kept.length, 1);
  const start = Math.min(kept[0][0][0], kept[0][1][0]);
  near(start, 4 + (6.31 - 5.05) / Math.tan((40 * Math.PI) / 180), 0.05);
});

test("overlapping sections keep only what shows above the other; a single section is drawn as before (#466)", () => {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), height: 2.75, rooms: [rect("a", 0, 0, 12, 8), rect("b", 6, 8, 11, 14)] }];
  // one section alone: the same triangles as drawn by itself
  b.settings.roof = { type: "custom", pitch: 40, overhang: 0.4, sections: [main] };
  const alone = buildRoof(b)[0].solid.count;
  b.settings.roof = { type: "custom", pitch: 40, overhang: 0.4, sections: [main, wing] };
  const [part] = buildRoof(b);
  assert.ok(part.solid.count > alone);
  // no roof triangle lies well below another section's roof over that section's walls
  const tops = [main, wing].map((s) => ({ s, g: sectionGeometry(s, { u0: 0, u1: 0, a: 0, b: 0 }) }));
  const top = (x: number, z: number) =>
    Math.max(
      ...tops.map(({ s, g }) => {
        if (x < s.x0 + 0.02 || x > s.x1 - 0.02 || z < s.z0 + 0.02 || z > s.z1 - 0.02) return -Infinity;
        const [u, v] = sectionUV(s, x, z);
        return sectionHeightAt(g, u, v) ?? -Infinity;
      }),
    );
  const p = part.solid.p;
  for (let i = 0; i < p.length; i += 9) {
    const x = (p[i] + p[i + 3] + p[i + 6]) / 3;
    const y = (p[i + 1] + p[i + 4] + p[i + 7]) / 3 + part.floor.elevation + part.base;
    const z = (p[i + 2] + p[i + 5] + p[i + 8]) / 3;
    assert.ok(!(y < top(x, z) - 0.3), `a triangle at ${x.toFixed(2)}, ${z.toFixed(2)} lies under the roof`);
  }
});

test("a turned section: its frame, its footprint and the plan point back in its frame all turn about the pivot (#634)", () => {
  const plain = section();
  const turned = section({ rotation: 90, pivot: [6, 4] });
  assert.equal(sectionTurn(plain), null);
  // 90° clockwise in the plan about the middle: the ridge (along x) now runs along z
  const fp = sectionFrame(plain);
  const ft = sectionFrame(turned);
  const ridge0 = ft.at(fp.u0, 4);
  const ridge1 = ft.at(fp.u1, 4);
  near(ridge0[0], 6);
  near(ridge1[0], 6);
  near(Math.abs(ridge1[1] - ridge0[1]), 12);
  // there and back again
  const [u, v] = sectionUV(turned, ...ft.at(3, 2));
  near(u, 3);
  near(v, 2);
  // the footprint: 8 wide and 12 long now
  const poly = sectionPolygon(turned, 0);
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  near(Math.max(...xs) - Math.min(...xs), 8);
  near(Math.max(...zs) - Math.min(...zs), 12);
  // on the turned section, not on the old rectangle's far corner
  assert.ok(onSection(turned, 6, -1.5));
  assert.ok(!onSection(turned, 11.5, 1));
  near(turnPoint(sectionTurn(turned), [12, 4])[0], 6);
});

test("walls end under a turned roof where it really lies; nothing changes for a roof that is not turned", () => {
  const plain = section();
  const turned = section({ rotation: 30 });
  const holder = (s: RoofSection) => ({ settings: { roof: { type: "custom" as const, pitch: 35, overhang: 0.4, sections: [s] } } });
  // the ridge of the turned roof runs through its middle at 30°: on it the roof is as high as the ridge
  const t = sectionTurn(turned)!;
  const onRidge = turnPoint(t, [9, 4]);
  near(roofUnderAt(holder(turned), onRidge[0], onRidge[1])!, roofUnderAt(holder(plain), 9, 4)!);
  // the old rectangle's corner lies outside the turned roof
  assert.equal(roofUnderAt(holder(turned), 11.8, 0.2), null);
});

test("a dormer on a turned section turns with it and still finds its parent and its hole (#634)", () => {
  const parent = section({ x1: 14, z1: 10, rotation: 25, pivot: [7, 5] });
  const d = proposeDormer(parent, "a", "d1");
  assert.equal(d.rotation, 25);
  assert.deepEqual(d.pivot, [7, 5]);
  assert.equal(dormerParent([parent, d], d), parent);
  const hole = dormerHole(parent, d)!;
  near(hole.u1 - hole.u0, 2, 1e-6);
  near(hole.v0, 0, 1e-6);
});

test("a cross gable at an angle on a bigger roof is cut by that roof like a wing, not given a dormer's hole", () => {
  const main = section({ x1: 14, z1: 10 });
  // a gable turned 35° standing on the main roof's slope (a bay's roof at an angle, the 45° gable from Discord)
  const bay = section({ id: "b", x0: 3.5, z0: 6, x1: 6, z1: 11, axis: "z", eave_a: 5.5, eave_b: 5.5, base: 5.4, rotation: 35, pivot: [4.75, 8.5] });
  assert.equal(dormerParent([main, bay], bay), main);
  assert.equal(turnedDormer([main, bay], bay), true);
  assert.equal(sectionsCut([main, bay], main, bay), true);
  // square to the ridge (0° or 90°) it is not turned, and meets the roof by its planes all the same (#1315)
  const square = { ...bay, rotation: 90 };
  assert.equal(turnedDormer([main, square], square), false);
  assert.equal(sectionsCut([main, square], main, square), true);
  // a flat roof on the slope still opens a hole in it
  const flat = { ...square, shape: "flat" as const };
  assert.equal(crossAsWing([main, flat], flat), false);
  assert.equal(sectionsCut([main, flat], main, flat), false);
  // a dormer turned along with its turned roof is still a dormer (#634)
  const tp = section({ x1: 14, z1: 10, rotation: 25, pivot: [7, 5] });
  const td = proposeDormer(tp, "a", "d1");
  assert.equal(turnedDormer([tp, td], td), false);
});

test("a low roof beside a higher storey is no wing of the roof above it: it ends at the wall under that roof (#1280)", () => {
  // the upper storey's roof begins at 5.2 m; the garage's roof beside it has its ridge at about 3.2 m
  const upper = section({ id: "upper", x0: 1.2, z0: 0, x1: 12.7, z1: 7.4, axis: "z", eave_a: 5.2, eave_b: 5.2, pitch_a: 25, pitch_b: 25, base: 5.2 });
  const garage = section({ id: "garage", x0: -0.2, z0: 1.2, x1: 1.2, z1: 7.4, axis: "x", eave_a: 1.66, eave_b: 1.66, pitch_a: 26.57, pitch_b: 26.57, base: 1.66 });
  assert.equal(wingJunction([upper, garage], garage), null);
  // as high as the roof's eave and above, it is a wing again
  const high = { ...garage, eave_a: 4.5, eave_b: 4.5, base: 4.5 };
  assert.ok(wingJunction([upper, high], high));
});

test("a turned wing is not joined at right angles: the other roof's planes cut it instead", () => {
  const main = section({ x1: 14, z1: 10 });
  const wing = section({ id: "w", x0: 4, z0: 8, x1: 10, z1: 16, axis: "z", eave_a: 3, eave_b: 3, rotation: 20 });
  assert.equal(wingJunction([main, wing], wing), null);
});

test("turning a roof takes its dormer along: both turn about the roof's point and the dormer stays on it", () => {
  const parent = section({ x1: 14, z1: 10 });
  const d = proposeDormer(parent, "a", "d1");
  const p: [number, number] = [7, 5];
  const tp = turnSectionAbout(parent, 40, p);
  const td = turnSectionAbout(d, 40, p);
  assert.equal(tp.rotation, 40);
  assert.deepEqual(tp.pivot, p);
  assert.equal(dormerParent([tp, td], td), tp);
  // the dormer's hole in its parent stays where it was
  const before = dormerHole(parent, d)!;
  const after = dormerHole(tp, td)!;
  for (const k of ["u0", "u1", "v0", "v1"] as const) near(after[k], before[k], 1e-6);
  // turning on and back again gives the roof as it was, its point kept
  const back = turnSectionAbout(turnSectionAbout(parent, 200, p), -200, p);
  assert.equal(back.rotation, 0);
  for (const k of ["x0", "z0", "x1", "z1"] as const) near(back[k], parent[k]);
});

test("a wall face a few millimetres outside its roof ends under that roof, not under a lower roof below (#1051)", () => {
  // the house roof starts at x = 1.113; the garage roof runs under it and beyond, its ridge 0.46 m above the top floor
  const main = section({ id: "main", axis: "z", x0: 1.113, z0: 0, x1: 9, z1: 10, eave_a: 5.18, eave_b: 5.18, pitch_a: 25, pitch_b: 25, base: 5.18 });
  const garage = section({ id: "garage", axis: "x", x0: -0.075, z0: 2, x1: 1.615, z1: 8, eave_a: 1.661, eave_b: 1.661, pitch_a: 26.57, pitch_b: 26.57, base: 1.661 });
  const b = { settings: { roof: { type: "custom" as const, pitch: 25, overhang: 0, sections: [main, garage] } } };
  const level = 2.74;
  const inside = roofUnderAt(b, 1.2, 5, level)!;
  // 6 mm outside the house roof: its edge counts (the eave, 5.18 m less the roof's thickness)
  near(roofUnderAt(b, 1.107, 5, level)!, 5.18 - 0.14);
  assert.ok(inside > 5, `under the house roof ${inside}`);
  // well outside: the garage roof alone, as before
  assert.ok(roofUnderAt(b, 0.9, 5, level)! < 3.1);
  // beside a roof with nothing else above: still no roof at all
  assert.equal(roofUnderAt({ settings: { roof: { ...b.settings.roof, sections: [main] } } }, 1.107, 5, level), null);
});

test("a cross gable as high as a roof with a hipped end meets it like a wing, nothing of either stays under the other (#970)", () => {
  // the main roof runs along z with a hip at its z0 end; the cross gable runs along x into it, as wide and as high,
  // flush with the hipped end: its slope on that side lies in the hip's plane
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), height: 2.75, rooms: [rect("main", 4, -2, 13, 12), rect("wing", 2, -2, 4, 7.3)] }];
  const main = section({ id: "main", x0: 4, z0: -2, x1: 13, z1: 12, axis: "z", eave_a: 2.75, eave_b: 2.75, pitch_a: 40, pitch_b: 40, base: 2.75, end_u0: "hip", end_u1: "gable" });
  const wing = section({ id: "wing", x0: 2, z0: -2, x1: 8.5, z1: 7, axis: "x", eave_a: 2.75, eave_b: 2.75, pitch_a: 40, pitch_b: 40, base: 2.75, overhang: 0, dormer: true });
  const sections = [main, wing];
  assert.equal(dormerParent(sections, wing), main);
  assert.ok(crossAsWing(sections, wing), "as high as its roof: cut like a wing");
  assert.ok(sectionsCut(sections, main, wing));
  // a real dormer, lower than the ridge, meets the slope the same way: in valleys, not by a hole of strips (#1315)
  const low = section({ id: "low", x0: 4, z0: 6, x1: 6, z1: 8, axis: "x", eave_a: 4, eave_b: 4, pitch_a: 35, pitch_b: 35, base: 2.75, dormer: true });
  assert.ok(crossAsWing([main, low], low));
  assert.ok(sectionsCut([main, low], low, main));
  b.settings.roof = { type: "custom", pitch: 40, overhang: 0, sections };
  const height = (s: RoofSection, x: number, z: number) => {
    const fr = sectionFrame(s);
    const [u, v] = sectionUV(s, x, z);
    if (u < fr.u0 || u > fr.u1 || v < 0 || v > fr.w) return null;
    return sectionHeightAt(sectionGeometry(s, { u0: 0, u1: 0, a: 0, b: 0 }), u, v);
  };
  const [part] = buildRoof(b);
  const p = part.solid.p;
  const c = part.solid.c;
  // the top faces (the lighter colour) where both roofs are: none lies under the higher of the two
  const topShade = Math.max(...c.filter((_, i) => i % 3 === 0));
  let both = 0;
  for (let t = 0; t + 8 < p.length; t += 9) {
    if (c[t] < topShade - 1e-6) continue;
    const x = (p[t] + p[t + 3] + p[t + 6]) / 3;
    const y = (p[t + 1] + p[t + 4] + p[t + 7]) / 3 + part.floor.elevation;
    const z = (p[t + 2] + p[t + 5] + p[t + 8]) / 3;
    const hm = height(main, x, z);
    const hw = height(wing, x, z);
    if (hm === null || hw === null || (Math.abs(y - hm) > 0.2 && Math.abs(y - hw) > 0.2)) continue;
    both++;
    assert.ok(y >= Math.max(hm, hw) - 0.05, `a face at (${x.toFixed(2)}, ${z.toFixed(2)}) stands ${(Math.max(hm, hw) - y).toFixed(2)} m under the other roof`);
  }
  assert.ok(both >= 4, `faces where both roofs are: ${both}`);
});

test("a flat roof opens under its roof windows: the glass looks into the room below, not onto the slab (#1078)", () => {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), rooms: [rect("a", 0, 0, 12, 8)] }];
  const flat = section({ id: "f", shape: "flat", base: 2.5, eave_a: 2.5, eave_b: 2.5, pitch_a: 0, pitch_b: 0, overhang: 0 });
  // the slab's faces crossing the vertical line through a plan point (x, z)
  const hits = (x: number, z: number) => {
    const p = buildRoof(b)[0].solid.p;
    let n = 0;
    for (let i = 0; i < p.length; i += 9) {
      const [ax, az, bx, bz, cx, cz] = [p[i], p[i + 2], p[i + 3], p[i + 5], p[i + 6], p[i + 8]];
      const d = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(d) < 1e-12) continue;
      const s = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / d;
      const t = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / d;
      if (s > 0 && t > 0 && s + t < 1) n++;
    }
    return n;
  };
  b.settings.roof = { type: "custom", pitch: 40, overhang: 0, sections: [flat] };
  // the slab: its top and its underside
  assert.equal(hits(4, 3), 2);
  const face = roofFaces(b).find((f) => f.flat)!;
  // a 1 × 1 m window with its lower left corner 3 m along and 2 m across the face
  b.settings.roof.windows = [{ id: "w", face: face.key, u: 3, v: 2, w: 1, h: 1, cover: null, contact: null, tilt: null }];
  const at = (u: number, v: number) => [face.o[0] + face.eu[0] * u + face.es[0] * v, face.o[2] + face.eu[2] * u + face.es[2] * v];
  const [mx, mz] = at(3.5, 2.5);
  assert.equal(hits(mx, mz), 0, "the slab is open under the window");
  // beside the window the slab is closed as before
  const [ox, oz] = at(5, 2.5);
  assert.equal(hits(ox, oz), 2);
  // a window reaching past the slab's rim leaves the slab closed (no cut through the edge)
  b.settings.roof.windows = [{ id: "w", face: face.key, u: face.lu - 0.5, v: 2, w: 1, h: 1, cover: null, contact: null, tilt: null }];
  const [ex, ez] = at(face.lu - 0.2, 2.5);
  assert.ok(hits(ex, ez) >= 2);
});

test("the single flat roof opens under its roof windows too (#1078)", () => {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), rooms: [rect("a", 0, 0, 12, 8)] }];
  b.settings.roof = { type: "flat", pitch: 0, overhang: 0.3 };
  const face = roofFaces(b).find((f) => f.flat)!;
  const solid = () => buildRoof(b)[0].solid.p.length;
  const closed = solid();
  b.settings.roof.windows = [{ id: "w", face: face.key, u: 3, v: 2, w: 1, h: 1, cover: null, contact: null, tilt: null }];
  // the slab gains the opening's sides and is triangulated round it
  assert.ok(solid() > closed);
});

test("a roof that begins at a floor's own level sits on that floor: its rooms are the attic (#1199)", async () => {
  const { sectionFloor } = await import("./roof-sections.ts");
  const { emptyBuilding, newFloor } = await import("./model.ts");
  const b = emptyBuilding();
  const room = (id: string, x0: number, z0: number, x1: number, z1: number) => ({ id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as [number, number][], floor_material: "wood" as const });
  b.floors = [
    { ...newFloor("eg", "EG", 0), height: 2.4, rooms: [room("a", 0, 0, 13, 9), room("g", 13, 0, 20, 6)] },
    { ...newFloor("og", "OG", 2.6), height: 2.4, rooms: [room("b", 0, 0, 13, 9)] },
  ];
  assert.equal(sectionFloor(b, { base: 2.6, x0: -0.5, z0: -0.5, x1: 13.5, z1: 9.5 })?.id, "og");
  // the garage roof beside it at the same height has no room of the upper floor under it
  assert.equal(sectionFloor(b, { base: 2.6, x0: 13, z0: 0, x1: 20, z1: 6 })?.id, "eg");
});

test("a garage with an open shelter still gives an outline when open sides count as walls (#1390)", () => {
  // 9 m wide at the back, 10 m at the front: the right side slants; the shelter at the back has walls on no outer side
  const xr = (z: number) => 9 + z / 8.5;
  const room = (id: string, points: Vec2[], wall_heights?: (number | null)[]): Room => ({ ...rect(id, 0, 0, 1, 1), points, wall_heights });
  const rooms = [
    room("shelter", [[0, 0], [9, 0], [xr(2.3), 2.3], [0, 2.3]], [0, 0, null, 0]),
    room("a", [[0, 2.3], [5.5, 2.3], [5.5, 8.5], [0, 8.5]]),
    room("b", [[5.5, 2.3], [xr(2.3), 2.3], [10, 8.5], [5.5, 8.5]]),
  ];
  assert.equal(floorOutline(rooms, [], 0.24, 0.12), null, "the walls alone do not close");
  const outline = floorOutline(rooms, [], 0.24, 0.12, true)!;
  assert.ok(outline, "an outline with the open sides");
  assert.equal(outline.length, 4, "the slanted side stays one straight edge");
  const box = polygonBox(outline);
  near(box.z0, -0.24);
  near(box.z1, 8.74);
  assert.ok(box.x1 > 10.2 && box.x1 < 10.3);
});

test("a free-shaped flat roof covers its own edge: a wall face on it ends under the roof like the rest (#1389)", () => {
  const b = emptyBuilding();
  const pts: Vec2[] = [[-0.24, -0.24], [8.24, -0.24], [8.24, 6.24], [-0.24, 6.24]];
  b.settings.roof = { type: "custom", pitch: 30, overhang: 0, sections: [{ id: "f", ...polygonBox(pts), points: pts, shape: "flat", axis: "x", eave_a: 2.5, eave_b: 2.5, pitch_a: 0, pitch_b: 0, base: 2.5, overhang: 0 }] };
  const inside = roofUnderAt(b, 4, 3);
  assert.ok(inside !== null);
  // on every edge, and a rounding step beside it (the outline is kept in centimetres)
  for (const [x, z] of [[8.24, 3], [-0.24, 3], [4, 6.24], [4, -0.24], [8.245, 3], [8.24, 6.24]]) assert.equal(roofUnderAt(b, x, z), inside, `at ${x}, ${z}`);
  // clearly beside the roof: none
  assert.equal(roofUnderAt(b, 8.4, 3), null);
});

test("walls under a flat or parapet roof reach up to its slab; under a sloped roof they end its thickness below (#1404)", () => {
  // a floor 4.37 m high under roofs at 2.82 m (an annex roof drawn over a tall single storey)
  const under = (shape: RoofSection["shape"]) => {
    const sec = section({ shape, eave_a: 2.82, eave_b: 2.82, base: 2.82 });
    return roofUnderAt({ settings: { roof: { type: "custom", overhang: 0, sections: [sec] } } }, 6, 0.01, 0);
  };
  // the flat and parapet slabs lie on the eave (2.82 … 3.07): no strip of air between wall top and roof
  near(under("flat")!, 2.82);
  near(under("parapet")!, 2.82);
  // a gable's slab hangs below its slope: the wall at the eave ends the slab's thickness lower, as before
  assert.ok(under("gable")! < 2.82 - 0.1);
});

test("an automatic roof turned into sections keeps the house's roof and its solar fields (#1484)", () => {
  const house = () => {
    const b = emptyBuilding();
    b.floors = [{ ...newFloor("eg", "EG", 0), rooms: [rect("barn", 0, 0, 16, 10), rect("wing", 0, 10, 8, 20)] }];
    b.settings.roof = { ...b.settings.roof, type: "gable", sections: [], solar: [{ id: "f1", face: "main:a" } as never, { id: "f2", face: "ground" } as never] };
    return b;
  };
  const b = house();
  let n = 0;
  roofToSections(b, () => `r${++n}`);
  assert.equal(b.settings.roof.type, "custom");
  assert.ok((b.settings.roof.sections ?? []).length >= 1);
  assert.deepEqual(b.settings.roof.solar!.map((f) => f.face), [`${b.settings.roof.sections![0].id}:a`, "ground"]);
  // a flat roof becomes flat sections
  const flat = house();
  flat.settings.roof.type = "flat";
  roofToSections(flat, () => `r${++n}`);
  assert.ok(flat.settings.roof.sections!.every((x) => x.shape === "flat"));
  // sections the plan already has are kept as they are, unless they are asked for anew
  const kept = b.settings.roof.sections!.map((x) => x.id);
  roofToSections(b, () => `r${++n}`);
  assert.deepEqual(b.settings.roof.sections!.map((x) => x.id), kept);
  roofToSections(b, () => `r${++n}`, true);
  assert.notDeepEqual(b.settings.roof.sections!.map((x) => x.id), kept);
});

test("an automatic roof turned into sections roofs only the highest floor, as it did: a lower garage stays open (#1484)", () => {
  const b = emptyBuilding();
  b.floors = [
    { ...newFloor("eg", "EG", 0), rooms: [rect("house", 0, 0, 10, 8), rect("garage", 10, 0, 16, 7)] },
    { ...newFloor("og", "OG", 2.6), rooms: [rect("upper", 0, 0, 10, 8)] },
  ];
  b.settings.roof = { ...b.settings.roof, type: "gable", sections: [] };
  let n = 0;
  roofToSections(b, () => `r${++n}`);
  const made = b.settings.roof.sections!;
  assert.equal(made.length, 1);
  assert.ok(made[0].x1 < 11 && made[0].base > 5, "the section lies on the upper floor, not over the garage");
  // asked for anew from the rooms, every floor gets its roof as before
  roofToSections(b, () => `r${++n}`, true);
  assert.equal(b.settings.roof.sections!.length, 2);
});

test("an automatic roof over a plan of many corners becomes one section, and what lies on it stays where it lay", () => {
  // an outline with steps: cut into rectangles it gave a gable per step, and the solar fields moved to the first
  for (const [type, ridge] of [["gable", "long"], ["gable", "short"], ["flat", "long"]] as const) {
    const b = emptyBuilding();
    b.floors = [{ ...newFloor("eg", "EG", 0), rooms: [rect("a", 0, 0, 7, 4), rect("b", 1.3, 4, 9, 7.5), rect("c", 3.1, 7.5, 6, 11), rect("d", 9, 5, 13.5, 6.2)] }];
    const sides = type === "flat" ? ["top"] : ["a", "b"];
    const field = (id: string, side: string, u: number): SolarField => ({ id, face: `main:${side}`, u, v: 0.6, rows: 2, cols: 3, portrait: true });
    b.settings.roof = { ...b.settings.roof, type, ridge, pitch: 30, overhang: 0.4, sections: [], solar: sides.map((x, i) => field(`f${i}`, x, 1.5 + i)), windows: sides.map((x, i) => ({ id: `w${i}`, face: `main:${x}`, u: 8 + i, v: 1 })) };
    const corners = () => {
      const faces = roofFaces(b);
      const roof = b.settings.roof;
      return [...roof.solar!, ...roof.windows!.map(windowAsField)].map((f) => fieldModules(fieldFace(b, f, faces)!, f).map((m) => m.corners));
    };
    const before = corners();
    assert.ok(before.every((mods) => mods.length > 0));
    roofToSectionsKeeping(b, () => "r1");
    assert.equal(b.settings.roof.sections!.length, 1, type);
    assert.ok([...b.settings.roof.solar!, ...b.settings.roof.windows!].every((f) => f.face.startsWith("r1:")));
    const after = corners();
    before.forEach((mods, i) => {
      // the same modules in space (a far side counts them from its other end)
      const now = after[i].flat();
      assert.equal(now.length, mods.flat().length);
      for (const c of mods.flat()) assert.ok(now.some((d) => Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2]) < 0.003), `${type} ${ridge} ${i}: ${c}`);
    });
  }
});
