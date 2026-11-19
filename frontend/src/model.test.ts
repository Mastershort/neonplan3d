import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding, homeFloors, isDecorative, liveFloors, liveZones, onDecorativeFloor, onDecorativeRoom, lockAlong, gangEntities, gangPlateWidth, gangsOf, floorElevation, linkedFloorElevation, moveFloorInHouse, newFloor, outdoorZones, zonesOf, openingPreset, openingStyle, normalizeBuilding, outdoorDrop, outdoorGround, outdoorSurface, furnitureCorner, resizeFurniture, roomTiles, sidelightLayout, spotGrid, surfaceHeight, syncCameraLooks, type Floor, type Furniture } from "./model.ts";

test("a sidelight sits opposite the hinge, on the hinge side when asked, and keeps the leaf at least half a metre", () => {
  const none = {};
  // hinge at the start: the panel at the end, the leaf from the start
  let l = sidelightLayout(1.6, "sidelight", true, none)!;
  assert.equal(l.panels.length, 1);
  assert.ok(l.panels[0][0] > 0.8 && Math.abs(l.panels[0][1] - 1.58) < 1e-9);
  assert.equal(l.x0, 0.02);
  // on the hinge side instead
  l = sidelightLayout(1.6, "sidelight", true, { sidelight_hinge: true })!;
  assert.equal(l.panels[0][0], 0.02);
  assert.ok(l.x0 > 0.3);
  // own widths, left and right, with two sidelights
  l = sidelightLayout(2.4, "sidelights", false, { sidelight_width: 0.3, sidelight_width2: 0.6 })!;
  assert.ok(Math.abs(l.panels[0][1] - 0.32) < 1e-9 && Math.abs(l.panels[1][0] - 1.78) < 1e-9);
  assert.ok(Math.abs(l.x1 - l.x0 - (2.4 - 0.04 - 0.9)) < 1e-9);
  // too wide: both shrink so the leaf keeps 0.5 m
  l = sidelightLayout(1.4, "sidelights", false, { sidelight_width: 1, sidelight_width2: 1 })!;
  assert.ok(Math.abs(l.x1 - l.x0 - 0.5) < 1e-9);
  assert.equal(sidelightLayout(1.0, "front", true, none), null);
});

test("a door without a style is a front door in an exterior wall and a room door inside", () => {
  assert.equal(openingStyle({ type: "door", style: null }, true), "front");
  assert.equal(openingStyle({ type: "door", style: null }, false), "interior");
  assert.equal(openingStyle({ type: "door", style: "sidelight" }, false), "sidelight");
  assert.equal(openingStyle({ type: "window", style: null }, true), "standard");
  // a window style on a door (or garbage) falls back to the automatic choice
  assert.equal(openingStyle({ type: "door", style: "bars" }, true), "front");
  assert.equal(openingPreset({ type: "door", leaves: 1, sill: 0, style: "front_glass" }), "front");
  assert.equal(openingPreset({ type: "door", leaves: 1, sill: 0, style: null }), "door");
});

const item = (type: string, x: number, z: number, h: number, extra: Partial<Furniture> = {}): Furniture => ({
  id: `${type}_${x}`,
  type,
  x,
  z,
  rotation: 0,
  w: 1,
  d: 0.6,
  h,
  variant: null,
  ...extra,
});

test("lights placed as devices become lamps of their mount type", () => {
  const b = emptyBuilding();
  const floor = newFloor("eg", "EG", 0);
  floor.placements = [
    { entity_id: "light.decke", x: 1, z: 2, y: null, mount: null },
    { entity_id: "light.lese", x: 3, z: 1, y: null, mount: "floor" },
    { entity_id: "switch.tv", x: 2, z: 2, y: null },
  ];
  b.floors = [floor];
  const out = normalizeBuilding(b).floors[0];
  assert.deepEqual(
    out.placements.map((p) => p.entity_id),
    ["switch.tv"],
  );
  assert.deepEqual(
    out.furniture.map((f) => [f.type, f.entity, f.x, f.z]),
    [
      ["lamp_ceiling", "light.decke", 1, 2],
      ["lamp_floor", "light.lese", 3, 1],
    ],
  );
  // normalising again changes nothing
  assert.equal(normalizeBuilding(b).floors[0].furniture.length, 2);
});

test("a light turned back into a device pin stays a pin", () => {
  const b = emptyBuilding();
  const floor = newFloor("eg", "EG", 0);
  floor.placements = [{ entity_id: "light.decke", x: 1, z: 2, y: null, mount: "wall", pin: true }];
  b.floors = [floor];
  const out = normalizeBuilding(b).floors[0];
  assert.deepEqual(out.placements.map((p) => p.entity_id), ["light.decke"]);
  assert.equal(out.furniture.length, 0);
});

test("a table lamp stands on the furniture below it", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.furniture = [item("nightstand", 1, 1, 0.5), item("table", 4, 1, 0.75), item("sofa", 7, 1, 0.8)];
  assert.equal(surfaceHeight(floor, 1.1, 1), 0.5);
  assert.equal(surfaceHeight(floor, 4, 1.2), 0.75);
  assert.equal(surfaceHeight(floor, 7, 1), 0, "no lamps on the sofa");
  assert.equal(surfaceHeight(floor, 10, 10), 0);
});

test("a spot grid spreads lamps evenly and leaves out cells outside an L-shaped room", () => {
  const square = { id: "r", name: "R", area_id: null, points: [[0, 0], [4, 0], [4, 2], [0, 2]] as [number, number][], floor_material: "wood" };
  assert.deepEqual(spotGrid(square, 1, 2), [
    [1, 1],
    [3, 1],
  ]);
  const l = { ...square, points: [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]] as [number, number][] };
  // 2 × 2 cells, the one at the bottom right lies outside the L
  assert.equal(spotGrid(l, 2, 2).length, 3);
});

test("outdoor lamps stand on the ground, or on a terrace", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.outdoor = [{ id: "t", type: "terrace", points: [[0, 0], [4, 0], [4, 3], [0, 3]] }];
  assert.equal(outdoorGround(floor, 10, 10), -0.2);
  assert.ok(Math.abs(outdoorGround(floor, 2, 1) - (-0.2 + 0.12)) < 1e-9);
  assert.equal(outdoorGround({ ...newFloor("og", "OG", 2.75), outdoor: [] }, 1, 1), 0);
});

test("the surface on top where areas overlap: a terrace drawn on a lawn, a path cut out of it (#893)", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.outdoor = [
    { id: "l", type: "lawn", points: [[-10, -10], [10, -10], [10, 10], [-10, 10]] },
    { id: "t", type: "terrace", points: [[0, 0], [4, 0], [4, 3], [0, 3]] },
  ];
  // the lawn is drawn first: the old lookup answers with it, the window light lay under the terrace
  assert.ok(Math.abs(outdoorGround(floor, 2, 1) - (-0.2 + 0.012)) < 1e-9);
  assert.ok(Math.abs(outdoorSurface(floor, 2, 1) - (-0.2 + 0.12)) < 1e-9);
  assert.ok(Math.abs(outdoorSurface(floor, 8, 8) - (-0.2 + 0.012)) < 1e-9);
  // an area cut out of the one beneath wins, even when lower
  floor.outdoor.push({ id: "p", type: "path", cut: true, points: [[1, 1], [2, 1], [2, 2], [1, 2]] } as never);
  assert.ok(Math.abs(outdoorSurface(floor, 1.5, 1.5) - (-0.2 + 0.02)) < 1e-9);
});

test("resizing drags one corner while the opposite corner stays", () => {
  const f: Furniture = { id: "f", type: "table", x: 1, z: 1, rotation: 0, w: 1, d: 1, h: 0.75, variant: null, entity: null, power: null };
  // pull the front-right corner from (1.5, 1.5) to (2.5, 2)
  assert.deepEqual(resizeFurniture(f, [1, 1], [2.5, 2], 0.05), { x: 1.5, z: 1.25, w: 2, d: 1.5 });
  // turned by 90°: local x points along +z in the plan, so dragging along +z makes it wider
  const turned = resizeFurniture({ ...f, rotation: 90 }, [1, 1], [0.5, 2.5], 0.05);
  assert.equal(turned.w, 2);
  assert.equal(turned.d, 1);
  // never smaller than 10 cm
  assert.equal(resizeFurniture(f, [1, 1], [0, 0], 0.05).w, 0.1);
});

test("a corner handle can sit out from a small item and still drag its corner (#908)", () => {
  const f: Furniture = { id: "f", type: "sensor_motion", x: 1, z: 1, rotation: 90, w: 0.1, d: 0.1, h: 0.1, variant: null, entity: null, power: null };
  const [cx, cz] = furnitureCorner(f, [1, 1]);
  assert.ok(Math.abs(cx - 0.95) < 1e-9 && Math.abs(cz - 1.05) < 1e-9);
  // 0.2 m out along both sides: the handle stands clear of the item
  const [hx, hz] = furnitureCorner(f, [1, 1], 0.2);
  assert.ok(Math.abs(hx - 0.75) < 1e-9 && Math.abs(hz - 1.25) < 1e-9);
  // the editor keeps the grab offset: the pointer at the handle leaves the size as it is
  assert.deepEqual(resizeFurniture(f, [1, 1], [hx - (hx - cx), hz - (hz - cz)], 0.05), { x: 1, z: 1, w: 0.1, d: 0.1 });
});

test("floors from Home Assistant levels are stacked by level", () => {
  assert.equal(floorElevation([], 0), 0);
  assert.equal(floorElevation([], 1), 2.75);
  assert.equal(floorElevation([], -1), -2.75);
  // without a level, the new floor goes on top
  assert.equal(floorElevation([newFloor("eg", "EG", 0)], null), 2.75);
});

test("rooms for areas are laid out beside the existing rooms", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.rooms = [{ id: "r", name: "R", area_id: null, points: [[0, 0], [5, 0], [5, 4], [0, 4]], floor_material: "wood" }];
  let n = 0;
  const rooms = roomTiles(floor, [{ area_id: "a", name: "Küche" }, { area_id: "b", name: "Bad" }, { area_id: "c", name: "Flur" }, { area_id: "d", name: "Büro" }], () => `t${n++}`);
  assert.equal(rooms.length, 4);
  assert.equal(rooms[0].name, "Küche");
  assert.equal(rooms[0].area_id, "a");
  assert.deepEqual(rooms[0].points[0], [6, 0]);
  // three per row
  assert.deepEqual(rooms[3].points[0], [6, 3.5]);
});

test("opening kinds: terrace doors are windows down to the floor, double ones have two leaves", () => {
  assert.equal(openingPreset({ type: "window", leaves: 2, sill: 0 }), "terrace_double");
  assert.equal(openingPreset({ type: "window", leaves: 1, sill: 0.9 }), "window");
  assert.equal(openingPreset({ type: "door", leaves: 2, sill: 0 }), "door_double");
  assert.equal(openingPreset({ type: "garage", leaves: 1, sill: 0 }), "garage");
});

test("a sloped area falls from its high edge to its low edge, lamps follow", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.outdoor = [{ id: "d", type: "driveway", points: [[0, 0], [10, 0], [10, 3], [0, 3]], slope: 1.2, slope_dir: "-x" }];
  const a = floor.outdoor[0];
  assert.equal(outdoorDrop(a, 10, 1), 0);
  assert.ok(Math.abs(outdoorDrop(a, 0, 1) - 1.2) < 1e-9);
  assert.ok(Math.abs(outdoorDrop(a, 5, 1) - 0.6) < 1e-9);
  assert.ok(Math.abs(outdoorGround(floor, 5, 1) - (-0.2 + 0.02 - 0.6)) < 1e-9);
});

test("a patch cut out of a lawn decides the ground inside it", () => {
  const floor = newFloor("eg", "EG", 0);
  floor.outdoor = [
    { id: "l", type: "lawn", points: [[0, 0], [10, 0], [10, 10], [0, 10]] },
    { id: "w", type: "wild", points: [[2, 2], [4, 2], [4, 4], [2, 4]], cut: true },
  ];
  assert.ok(Math.abs(outdoorGround(floor, 3, 3) - (-0.2 + 0.03)) < 1e-9);
  assert.ok(Math.abs(outdoorGround(floor, 8, 8) - (-0.2 + 0.012)) < 1e-9);
});

test("a glass wall is a preset of its own (#163)", () => {
  assert.equal(openingPreset({ type: "window", leaves: 1, sill: 0, style: "glass_wall" }), "glass_wall");
  assert.equal(openingPreset({ type: "window", leaves: 1, sill: 0, style: null }), "terrace");
});

test("outdoor areas with a Home Assistant area act as rooms; hedges, fences and areas without one do not (#100)", () => {
  const sq = (x: number): [number, number][] => [[x, 0], [x + 2, 0], [x + 2, 2], [x, 2]];
  const floor = {
    ...newFloor("f", "EG", 0),
    rooms: [{ id: "r", name: "Küche", area_id: "kitchen", points: sq(0), floor_material: "wood" }],
    outdoor: [
      { id: "g", type: "lawn" as const, points: sq(5), area_id: "garden", name: "Garten" },
      { id: "t", type: "terrace" as const, points: sq(10) },
      { id: "h", type: "hedge" as const, points: sq(15), area_id: "garden" },
    ],
  };
  const zones = outdoorZones(floor);
  assert.deepEqual(zones.map((z) => [z.id, z.name, z.area_id, z.outdoor]), [["g", "Garten", "garden", true]]);
  assert.deepEqual(zonesOf(floor).map((z) => z.id), ["r", "g"]);
});

test("a wall switch or socket has one to four gangs; the same entity on two sockets counts once (#593)", () => {
  assert.deepEqual(gangsOf({ gangs: null }), [{ entity: null }]);
  assert.equal(gangsOf({ gangs: Array.from({ length: 6 }, () => ({ entity: null })) }).length, 4);
  assert.equal(gangPlateWidth(1), 0.085);
  assert.equal(gangPlateWidth(3), 0.227);
  assert.equal(gangPlateWidth(9), gangPlateWidth(4));
  assert.deepEqual(gangEntities({ gangs: [{ entity: "switch.relais" }, { entity: "switch.relais" }, { entity: "none" }, { entity: "light.flur" }] }), ["switch.relais", "light.flur"]);
});

test("a lamp fits under a high worktop step and stands on the floor; on a kitchen worktop it stands on top (#614)", () => {
  const floor = newFloor("f", "F", 0);
  const top = (h: number): Furniture => ({ id: `w${h}`, type: "worktop", x: 1, z: 1, rotation: 0, w: 1, d: 0.6, h, variant: null });
  floor.furniture = [top(1.6)];
  assert.equal(surfaceHeight(floor, 1, 1, 0.45), 0);
  assert.equal(surfaceHeight(floor, 1, 1, 1.8), 1.6);
  assert.equal(surfaceHeight(floor, 1, 1), 1.6);
  floor.furniture = [top(0.92)];
  assert.equal(surfaceHeight(floor, 1, 1, 0.45), 0.92);
});

test("a lock sits on the main leaf of a double door, not on the seam (#645)", () => {
  const terrace = { type: "window" as const, style: null, width: 2, leaves: 2 as const };
  assert.equal(lockAlong(terrace, true), 0.5);
  assert.equal(lockAlong(terrace, false), 1.5);
  const single = { type: "door" as const, style: null, width: 0.9, leaves: 1 as const };
  assert.equal(lockAlong(single, true), 0.45);
  // a sidelight opposite the hinge: the lock stays on the leaf
  const lit = { type: "door" as const, style: "sidelight" as const, width: 1.6, leaves: 1 as const };
  const l = sidelightLayout(1.6, "sidelight", true, {})!;
  assert.ok(Math.abs(lockAlong(lit, true) - (l.x0 + l.x1) / 2) < 1e-9);
});

test("a camera and its look stay together: either one moved takes the other along, the camera gone takes its look (#779)", () => {
  const make = () => {
    const b = emptyBuilding();
    const f = newFloor("eg", "EG", 0);
    f.placements.push({ entity_id: "camera.flur", x: 1, z: 1, y: null, rotation: 0 });
    f.furniture.push({ id: "look", type: "camera_dome", x: 1, z: 1, rotation: 0, w: 0.2, d: 0.2, h: 0.2, variant: null, entity: "none", look_of: "camera.flur" } as Furniture);
    b.floors = [f];
    return b;
  };
  const base = make();
  const moved = structuredClone(base);
  moved.floors[0].placements[0].x = 3;
  syncCameraLooks(moved, base);
  assert.equal(moved.floors[0].furniture[0].x, 3);
  const dragged = structuredClone(base);
  dragged.floors[0].furniture[0].z = 4;
  dragged.floors[0].furniture[0].rotation = 90;
  syncCameraLooks(dragged, base);
  assert.equal(dragged.floors[0].placements[0].z, 4);
  assert.equal(dragged.floors[0].placements[0].rotation, 90);
  const gone = structuredClone(base);
  gone.floors[0].placements = [];
  syncCameraLooks(gone, base);
  assert.equal(gone.floors[0].furniture.length, 0);
});

test("a camera's look hangs at the camera's height, not on the floor (#779)", () => {
  const b = emptyBuilding();
  const f = newFloor("eg", "EG", 0);
  f.placements.push({ entity_id: "camera.flur", x: 1, z: 1, y: 1.8, rotation: 0 }, { entity_id: "camera.decke", x: 2, z: 2, y: null, rotation: 0, mount: "ceiling" });
  f.furniture.push(
    { id: "a", type: "camera_dome", x: 1, z: 1, rotation: 0, w: 0.2, d: 0.2, h: 0.2, variant: null, entity: "none", look_of: "camera.flur" } as Furniture,
    { id: "b", type: "camera_dome", x: 2, z: 2, rotation: 0, w: 0.2, d: 0.2, h: 0.2, variant: null, entity: "none", look_of: "camera.decke" } as Furniture,
  );
  b.floors = [f];
  const next = structuredClone(b);
  syncCameraLooks(next, b);
  assert.equal(next.floors[0].furniture[0].mount_y, 1.7);
  assert.equal(next.floors[0].furniture[1].mount_y, 2.3);
  next.floors[0].placements[0].y = 2.4;
  const later = structuredClone(next);
  syncCameraLooks(later, next);
  assert.equal(later.floors[0].furniture[0].mount_y, 2.3);
});

test("a floor moves up and down the house by swapping heights with its neighbour (#1352)", () => {
  const f = (id: string, elevation: number, height = 2.5) => ({ ...newFloor(id, id, elevation), height });
  const house = [f("eg", 0), f("og", 2.75), f("dg", 5.5, 2.2)];
  // the attic one place down: it takes the upper floor's place, the upper floor stands on it with the same gap
  const down = moveFloorInHouse(house, "dg", -1)!;
  assert.deepEqual(down.map((x) => [x.id, x.elevation]), [["eg", 0], ["dg", 2.75], ["og", 5.2]]);
  // … and back up again: as it was
  assert.deepEqual(moveFloorInHouse(down, "dg", 1)!.map((x) => [x.id, x.elevation]), [["eg", 0], ["og", 2.75], ["dg", 5.5]]);
  // nothing above the top floor, nothing below the lowest
  assert.equal(moveFloorInHouse(house, "dg", 1), null);
  assert.equal(moveFloorInHouse(house, "eg", -1), null);
  // the list given is not changed
  assert.equal(house[2].elevation, 5.5);
});

test("a floor hanging in the air comes down onto the one below instead of swapping", () => {
  const f = (id: string, elevation: number) => ({ ...newFloor(id, id, elevation), height: 2.5 });
  // the upper floor was deleted: the attic floats a storey above the ground floor
  const gap = [f("eg", 0), f("dg", 5.5)];
  assert.deepEqual(moveFloorInHouse(gap, "dg", -1)!.map((x) => [x.id, x.elevation]), [["eg", 0], ["dg", 2.75]]);
});

test("a new floor whose Home Assistant level is above all others goes on top of the house", () => {
  const f = (id: string, elevation: number, height: number) => ({ ...newFloor(id, id, elevation), height });
  // high rooms: the upper floor stands at 3.4 m, a standard storey would put a level-2 floor at 5.5 m – fine here,
  // but with level 1 and 2 swapped in Home Assistant, or lower storeys, the level alone put it between the two
  const house = [f("eg", 0, 3.1), f("og", 3.4, 3.1)];
  const levels: Record<string, number> = { eg: 0, og: 1 };
  assert.equal(linkedFloorElevation(house, 2, (x) => levels[x.id]), 6.75);
  // a level between the others keeps its place by the level
  assert.equal(linkedFloorElevation(house, 0.5, (x) => levels[x.id]), 1.38);
  // no linked floors yet: by the level, as before
  assert.equal(linkedFloorElevation(house, 2, () => null), 5.5);
});

test("decorative floors are drawn with the house but are not live; the flag survives loading", () => {
  const b = emptyBuilding();
  const eg = { ...newFloor("eg", "EG", 0), decorative: true };
  const og = newFloor("og", "OG", 2.8);
  const dg = { ...newFloor("dg", "DG", 5.6), decorative: true };
  b.floors = [eg, og, dg];
  assert.equal(isDecorative(eg), true);
  assert.equal(isDecorative(og), false);
  // a missing flag (every plan so far) or anything but true is a normal floor
  assert.equal(isDecorative({ ...og, decorative: false }), false);
  assert.deepEqual(
    liveFloors(b).map((f) => f.id),
    ["og"],
  );
  // loading keeps the flag (and a plan without it stays without)
  const loaded = normalizeBuilding(structuredClone(b));
  assert.deepEqual(
    loaded.floors.map((f) => f.decorative),
    [true, undefined, true],
  );
});

test("a floor id names a decorative floor only when that floor is decorative", () => {
  const b = emptyBuilding();
  b.floors = [{ ...newFloor("eg", "EG", 0), decorative: true }, newFloor("og", "OG", 2.8)];
  assert.equal(onDecorativeFloor(b, "eg"), true);
  assert.equal(onDecorativeFloor(b, "og"), false);
  // the house view, an empty tap and an unknown floor are no decorative floor
  assert.equal(onDecorativeFloor(b, null), false);
  assert.equal(onDecorativeFloor(b, ""), false);
  assert.equal(onDecorativeFloor(b, "dg"), false);
});

test("decorative rooms and outdoor areas are drawn but not live; a decorative floor has no live zones at all", () => {
  const b = emptyBuilding();
  const square = (x: number): [number, number][] => [[x, 0], [x + 4, 0], [x + 4, 4], [x, 4]];
  const og = {
    ...newFloor("og", "OG", 2.8),
    rooms: [
      { id: "wz", name: "Wohnzimmer", area_id: null, points: square(0), floor_material: "wood" },
      { id: "th", name: "Treppenhaus", area_id: null, points: square(4), floor_material: "tiles", decorative: true },
    ],
  };
  const eg = {
    ...newFloor("eg", "EG", 0),
    rooms: [{ id: "nb", name: "Nachbar", area_id: null, points: square(0), floor_material: "wood" }],
    outdoor: [
      { id: "g1", type: "lawn", points: square(10), area_id: "garten", name: "Garten" },
      { id: "g2", type: "lawn", points: square(20), area_id: "garten_nachbar", name: "Garten Nachbar", decorative: true },
    ],
  } as Floor;
  b.floors = [eg, og];
  assert.deepEqual(
    liveZones(og).map((r) => r.id),
    ["wz"],
  );
  assert.deepEqual(
    liveZones(eg).map((r) => r.id),
    ["nb", "g1"],
  );
  // the flag reaches the outdoor area acting as a room
  assert.equal(zonesOf(eg).find((r) => r.id === "g2")?.decorative, true);
  assert.equal(onDecorativeRoom(b, "og", "th"), true);
  assert.equal(onDecorativeRoom(b, "og", "wz"), false);
  assert.equal(onDecorativeRoom(b, "eg", "g2"), true);
  assert.equal(onDecorativeRoom(b, "og", null), false);
  // on a decorative floor every room is decoration
  eg.decorative = true;
  assert.deepEqual(liveZones(eg), []);
  assert.equal(onDecorativeRoom(b, "eg", "nb"), true);
});

test("a floor with nothing of one's own left is decoration; one with only a garden of one's own is live, but no home", () => {
  const square = (x: number): [number, number][] => [[x, 0], [x + 4, 0], [x + 4, 4], [x, 4]];
  const room = (id: string, decorative?: boolean) => ({ id, name: id, area_id: null, points: square(id.length * 5), floor_material: "wood", ...(decorative ? { decorative } : {}) });
  const garden = (decorative?: boolean) => ({ id: "g", type: "lawn", points: square(30), area_id: "garten", name: "Garten", ...(decorative ? { decorative } : {}) }) as Floor["outdoor"][number];
  const b = emptyBuilding();
  const eg = { ...newFloor("eg", "EG", 0), rooms: [room("nachbar", true), room("flur", true)] } as Floor;
  const og = { ...newFloor("og", "OG", 2.8), rooms: [room("wohnen"), room("treppe", true)] } as Floor;
  b.floors = [eg, og];
  // every room of the ground floor is the neighbours': the floor is decoration, without its own mark
  assert.equal(isDecorative(eg), true);
  assert.equal(eg.decorative, undefined);
  assert.deepEqual(liveFloors(b).map((f) => f.id), ["og"]);
  // a garden of one's own on it: it can be opened (for the garden), but the home is still the flat upstairs
  eg.outdoor = [garden()];
  assert.equal(isDecorative(eg), false);
  assert.deepEqual(liveFloors(b).map((f) => f.id), ["eg", "og"]);
  assert.deepEqual(homeFloors(b).map((f) => f.id), ["og"]);
  // the neighbours' garden is decoration again
  eg.outdoor = [garden(true)];
  assert.equal(isDecorative(eg), true);
  // a floor without rooms (only a garden) is no decoration
  assert.equal(isDecorative({ ...newFloor("x", "X", 0), outdoor: [garden()] } as Floor), false);
});
