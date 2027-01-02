import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding, newFloor, type Building } from "./model.ts";
import { composeSite, placePoint, siteOwner } from "./site.ts";
import { fieldFace, fieldModules, roofFaces, windowAsField } from "./solar.ts";

function house(): Building {
  const eg = newFloor("eg", "EG", 0);
  eg.rooms = [{ id: "wohnen", name: "Wohnen", area_id: null, points: [[0, 0], [6, 0], [6, 4], [0, 4]], floor_material: "wood" }];
  return { ...emptyBuilding(), floors: [eg, newFloor("og", "OG", 2.75)] };
}

function garden(): Building {
  const gh = newFloor("gh", "Gartenhaus", 0);
  gh.rooms = [{ id: "werk", name: "Werkstatt", area_id: "garten", points: [[0, 0], [4, 0], [4, 3], [0, 3]], floor_material: "wood" }];
  gh.openings = [{ id: "tuer", room_id: "werk", edge: 0, offset: 1, width: 0.9, type: "door" } as never];
  gh.furniture = [{ id: "bank", type: "workbench", x: 1, z: 1, rotation: 0 } as never];
  gh.placements = [{ entity_id: "light.werk", x: 2, z: 1.5, rotation: 0 } as never];
  return { ...emptyBuilding(), floors: [gh] };
}

test("a point turns clockwise in the plan like the editor's 90° turn, then moves to its place", () => {
  assert.deepEqual(placePoint([1, 0], { on: true, x: 10, y: 5, rot: 90 }), [10, 6]);
  assert.deepEqual(placePoint([0, 1], { on: true, x: 10, y: 5, rot: 90 }), [9, 5]);
  assert.deepEqual(placePoint([2, 3], { on: true, x: 0, y: 0, rot: 0 }), [2, 3]);
});

test("the garden house joins the house's ground floor at its place, its ids prefixed with its plan", () => {
  const b = composeSite(house(), [{ id: "pgarten", building: garden(), site: { on: true, x: 12, y: 8, rot: 90 } }]);
  assert.deepEqual(
    b.floors.map((f) => f.id),
    ["eg", "og"],
  );
  const eg = b.floors[0];
  assert.deepEqual(
    eg.rooms.map((r) => r.id),
    ["wohnen", "pgarten:werk"],
  );
  // (0,0) → (12,8), (4,0) → (12,12)
  assert.deepEqual(eg.rooms[1].points.slice(0, 2), [
    [12, 8],
    [12, 12],
  ]);
  const door = eg.openings.find((o) => o.id === "pgarten:tuer")!;
  assert.equal(door.room_id, "pgarten:werk");
  const bench = eg.furniture.find((m) => m.id === "pgarten:bank")!;
  assert.deepEqual([bench.x, bench.z, bench.rotation], [11, 9, 90]);
  // a device keeps its entity, it only stands elsewhere
  assert.deepEqual(eg.placements.at(-1), { entity_id: "light.werk", x: 10.5, z: 10, rotation: 90 });
  // the house is left as it was
  assert.equal(house().floors[0].rooms.length, 1);
});

test("a plan not on the property (a holiday flat) stays out; a floor at a height of its own is a floor of its own", () => {
  const flat = garden();
  flat.floors[0].elevation = 6;
  const b = composeSite(house(), [
    { id: "pferien", building: garden(), site: null },
    { id: "pturm", building: flat, site: { on: true, x: 0, y: 20, rot: 0 } },
  ]);
  assert.deepEqual(
    b.floors.map((f) => f.id),
    ["eg", "og", "pturm:gh"],
  );
});

test("a tapped room of the property view belongs to its plan", () => {
  assert.deepEqual(siteOwner("pgarten:werk", "main"), { plan: "pgarten", id: "werk" });
  assert.deepEqual(siteOwner("wohnen", "main"), { plan: "main", id: "wohnen" });
});

test("every building keeps its own roof: both become sections, the garden house's turned and moved with it", () => {
  const h = house();
  h.settings.roof = { ...h.settings.roof, type: "gable", pitch: 35, overhang: 0.4 };
  const g = garden();
  g.settings.roof = { ...g.settings.roof, type: "gable", pitch: 30, overhang: 0.3 };
  const b = composeSite(h, [{ id: "pgarten", building: g, site: { on: true, x: 12, y: 8, rot: 90 } }]);
  const secs = b.settings.roof.sections ?? [];
  assert.equal(b.settings.roof.type, "custom");
  assert.ok(secs.some((x) => !x.id.startsWith("pgarten:")), "the house's own roof");
  const own = secs.filter((x) => x.id.startsWith("pgarten:"));
  assert.ok(own.length >= 1, "the garden house's roof");
  // turned by 90° about its origin and moved: its pivot lies at the garden house's place
  assert.equal(own[0].rotation, 90);
  assert.ok(own[0].pivot![0] > 9 && own[0].pivot![0] < 12.5, String(own[0].pivot));
  // a plan without a roof brings none
  g.settings.roof = { ...g.settings.roof, type: "none" };
  const none = composeSite(h, [{ id: "pgarten", building: g, site: { on: true, x: 12, y: 8, rot: 90 } }]);
  assert.ok((none.settings.roof.sections ?? []).every((x) => !x.id.startsWith("pgarten:")));
});

test("a building without rooms brings no roof to the property: sections left from deleted rooms stay out (#986)", () => {
  // the main plan: rooms deleted, three sections left over; the new plan beside it has one room
  const h = house();
  for (const f of h.floors) f.rooms = [];
  h.settings.roof = { ...h.settings.roof, type: "custom", sections: [{ id: "roof_old", x0: 11, z0: 15, x1: 17, z1: 21, shape: "flat", axis: "z", eave_a: 5.5, eave_b: 5.5, pitch_a: 35, pitch_b: 35, base: 5.5 }] };
  const g = garden();
  g.settings.roof = { ...g.settings.roof, type: "flat", pitch: 35, overhang: 0.4 };
  const b = composeSite(h, [{ id: "pneu", building: g, site: { on: true, x: 0, y: 0, rot: 0 } }]);
  const secs = b.settings.roof.sections ?? [];
  assert.ok(!secs.some((x) => x.id === "roof_old"), "the empty main plan's leftover sections");
  assert.ok(secs.some((x) => x.id.startsWith("pneu:")), "the new plan's own roof");
});

test("items the plans carry themselves come along, each plan's under its own name", () => {
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const item = (name: string, w: number) => ({ id: "s1", name: { en: name }, size: [w, 1, 1] as [number, number, number], parts: [part] });
  const main = house();
  main.settings = { ...main.settings, items: { s1: item("house", 1) } };
  main.floors[0].furniture = [{ id: "treppe", type: "pack:plan:s1", x: 1, z: 1, rotation: 0 } as never];
  // the garden house was copied from somewhere: its item has the same id, but is another one
  const other = garden();
  other.settings = { ...other.settings, items: { s1: item("garden", 2) } };
  other.floors[0].furniture.push({ id: "stufen", type: "pack:plan:s1", x: 2, z: 2, rotation: 0 } as never);
  const b = composeSite(main, [{ id: "pgarten", building: other, site: { on: true, x: 12, y: 8, rot: 0 } }]);
  const types = Object.fromEntries(b.floors[0].furniture.map((m) => [m.id, m.type]));
  assert.equal(types.treppe, "pack:plan:s1");
  assert.equal(types["pgarten:stufen"], "pack:plan:pgarten:s1");
  assert.equal(types["pgarten:bank"], "workbench");
  assert.deepEqual(Object.keys(b.settings.items ?? {}), ["s1", "pgarten:s1"]);
  assert.equal(b.settings.items?.["s1"].name.en, "house");
  assert.equal(b.settings.items?.["pgarten:s1"].name.en, "garden");
  // the plans themselves stay as they are
  assert.deepEqual(Object.keys(main.settings.items ?? {}), ["s1"]);
  assert.equal(other.floors[0].furniture[1].type, "pack:plan:s1");
  // a plan not on the property brings nothing; a property without such items has none
  const off = composeSite(main, [{ id: "pgarten", building: other, site: { on: false, x: 0, y: 0, rot: 0 } }]);
  assert.deepEqual(Object.keys(off.settings.items ?? {}), ["s1"]);
  assert.equal(composeSite(house(), [{ id: "pgarten", building: garden(), site: { on: true, x: 12, y: 8, rot: 0 } }]).settings.items, undefined);
});

test("on the property an automatic roof stays one roof on the highest floor, with its solar fields where they lay", () => {
  // two floors, the lower one bigger: proposed from the rooms, the lower floor got a roof of its own beside the
  // upper one, and the fields went onto whichever section came first
  const rect = (id: string, x0: number, z0: number, x1: number, z1: number) => ({ id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as [number, number][], floor_material: "wood" as const });
  for (const type of ["gable", "flat"] as const) {
    const main: Building = { ...emptyBuilding(), floors: [{ ...newFloor("eg", "EG", 0), rooms: [rect("a", 0, 0, 12, 8), rect("b", 12, 2, 15, 6)] }, { ...newFloor("og", "OG", 2.75), rooms: [rect("c", 0, 0, 8, 8)] }] };
    const side = type === "flat" ? "top" : "b";
    main.settings.roof = { ...main.settings.roof, type, pitch: 30, overhang: 0.4, sections: [], solar: [{ id: "f", face: `main:${side}`, u: 1, v: 0.5, rows: 2, cols: 3, portrait: true }], windows: [{ id: "w", face: `main:${side}`, u: 6, v: 1 }] };
    const where = (b: Building) => {
      const faces = roofFaces(b);
      return [...b.settings.roof.solar!, ...b.settings.roof.windows!.map(windowAsField)].flatMap((f) => fieldModules(fieldFace(b, f, faces)!, f).flatMap((m) => m.corners));
    };
    const before = where(main);
    const site = composeSite(main, [{ id: "pgarten", building: garden(), site: { on: true, x: 20, y: 0, rot: 0 } }]);
    const own = site.settings.roof.sections!.filter((x) => !x.id.includes(":"));
    assert.equal(own.length, 1, type);
    assert.ok(own[0].base > 5 && own[0].x1 < 9, "on the upper floor only");
    const after = where(site);
    assert.equal(after.length, before.length);
    for (const c of before) assert.ok(after.some((d) => Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2]) < 0.003), `${type}: ${c}`);
    // the plan itself is untouched
    assert.equal(main.settings.roof.type, type);
    assert.equal(main.settings.roof.solar![0].face, `main:${side}`);
  }
});
