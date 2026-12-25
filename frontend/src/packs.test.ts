import assert from "node:assert/strict";
import { test } from "node:test";
import { isLamp, newFloor, setTerrain, type Building, type Furniture } from "./model.ts";
import { isCooktopZone, isPackCooktop, isPackSensor, fixedSize, furnitureSize, isElectric, mountBase, packDisplay, packItem, packItemName, packName, packsVersion, packType, setPacks, setPlanItems, type FurniturePack } from "./packs.ts";

const pack: FurniturePack = {
  id: "demo.pack",
  name: "Demo",
  publisher: "Demo",
  licensee: null,
  items: [{ id: "tv", name: { de: "Fernseher groß", en: "Big TV" }, size: [2, 0.3, 1.2], electric: true, parts: [{ shape: "box", x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "dark" }] }],
};

test("pack furniture resolves by type, with size, name and power link", () => {
  setPacks([pack]);
  const type = packType("demo.pack", "tv");
  assert.equal(type, "pack:demo.pack:tv");
  assert.deepEqual(furnitureSize(type), [2, 0.3, 1.2]);
  assert.equal(isElectric(type), true);
  assert.equal(packItemName(packItem(type)!, "de-DE"), "Fernseher groß");
  assert.equal(packItemName(packItem(type)!, "fr"), "Big TV");
  // built-in types keep their sizes; a removed pack leaves a plain default box
  assert.equal(furnitureSize("sofa").length, 3);
  setPacks([]);
  assert.equal(packItem(type), undefined);
  assert.deepEqual(furnitureSize(type), [0.6, 0.6, 0.8]);
  assert.equal(isElectric(type), false);
});

test("pack items stand on the floor, on furniture, on a wall or hang from the ceiling", () => {
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  setPacks([
    {
      id: "p",
      name: "P",
      publisher: "P",
      licensee: null,
      items: [
        { id: "island", name: { en: "Island" }, size: [2, 1, 0.9], surface: true, parts: [part] },
        { id: "coffee", name: { en: "Coffee" }, size: [0.3, 0.4, 0.4], mount: "surface", electric: true, parts: [part] },
        { id: "box", name: { en: "Wallbox" }, size: [0.3, 0.15, 0.4], mount: "wall", wall_y: 1.1, parts: [part] },
        { id: "chandelier", name: { en: "Chandelier" }, size: [0.8, 0.8, 0.6], mount: "ceiling", light: "pendant", parts: [{ ...part, glow: true }] },
      ],
    },
  ]);
  const floor = newFloor("f", "F", 0);
  floor.furniture = [{ id: "i", type: "pack:p:island", x: 0, z: 0, rotation: 0, w: 2, d: 1, h: 0.9, variant: null }];
  assert.equal(mountBase(floor, { type: "pack:p:coffee", x: 0.2, z: 0, h: 0.4 }), 0.9);
  assert.equal(mountBase(floor, { type: "pack:p:coffee", x: 3, z: 0, h: 0.4 }), 0);
  assert.equal(mountBase(floor, { type: "pack:p:box", x: 0, z: 0, h: 0.4 }), 1.1);
  // a wall item hung at another height
  assert.equal(mountBase(floor, { type: "pack:p:box", x: 0, z: 0, h: 0.4, mount_y: 1.6 }), 1.6);
  // a ceiling lamp hangs 5 mm under the ceiling, so its top never lies in the floor above (#1191)
  assert.ok(Math.abs(mountBase(floor, { type: "pack:p:chandelier", x: 0, z: 0, h: 0.6 }) - 1.895) < 1e-9);
  assert.equal(isLamp("pack:p:chandelier"), true);
  assert.equal(isLamp("pack:p:island"), false);
  setPacks([]);
});

test("our packs show an English name outside German, others keep theirs (#224)", () => {
  assert.equal(packName({ id: "mastershort.office", name: "Büro & Gaming" }, "en"), "Office & Gaming");
  assert.equal(packName({ id: "mastershort.office", name: "Büro & Gaming" }, "de-DE"), "Büro & Gaming");
  assert.equal(packName({ id: "mastershort.living_sample", name: "Wohnzimmer – Schnupper-Pack" }, "fr"), "Living Room – Sampler");
  assert.equal(packName({ id: "pro_weather", name: "Wetter draußen" }, "en"), "Pro: Weather Outside");
  // #825: the newer packs, Pro add-ons and modules have English names too
  assert.equal(packName({ id: "mastershort.announce", name: "Modul: Durchsagen" }, "en"), "Module: Announcements");
  assert.equal(packName({ id: "pro_heat", name: "Pro: Wärme Pro" }, "en-GB"), "Pro: Heat Pro");
  assert.equal(packName({ id: "mastershort.cabinet_kit", name: "Schränke & Regale – Baukasten" }, "en"), "Cabinets & Shelves – Kit");
  // one newer than the table keeps its name, its kind in English
  assert.equal(packName({ id: "mastershort.later", name: "Modul: Später" }, "en"), "Module: Später");
  assert.equal(packName({ id: "someone.else", name: "Möbel" }, "en"), "Möbel");
});

test("a status light is no display: printers ask for a device, TVs for a media player", () => {
  setPacks([
    {
      id: "t",
      name: "T",
      publisher: "x",
      items: [
        { id: "tv", name: { en: "TV" }, size: [1.2, 0.08, 0.7], parts: [{ shape: "box", x: 0, z: 0.4, w: 0.95, d: 0.1, y: 0.05, h: 0.9, color: "accent", screen: true }] },
        { id: "printer", name: { en: "Printer" }, size: [0.39, 0.4, 0.46], parts: [{ shape: "box", x: -0.3, z: 0.5, w: 0.2, d: 0.0125, y: 0.03, h: 0.07, color: "accent", screen: true }] },
      ],
    } as unknown as FurniturePack,
  ]);
  assert.equal(packDisplay("pack:t:tv"), true);
  assert.equal(packDisplay("pack:t:printer"), false);
  setPacks([]);
});

test("a pack cooktop is found by its zones: thin discs on its top (they glow while it cooks)", () => {
  const zone = { shape: "cyl" as const, x: -0.2, z: -0.2, w: 0.25, d: 0.25, y: 0.99, h: 0.003, color: "metal" };
  const pack: FurniturePack = {
    format: "fp3dpack",
    version: 1,
    id: "test.kitchen",
    name: "Küche",
    publisher: "t",
    licensee: null,
    items: [
      { id: "hob_80", name: "Kochfeld", size: [0.8, 0.62, 0.92], electric: true, parts: [{ shape: "box", x: 0, z: 0, w: 1, d: 1, y: 0, h: 0.95, color: "white" }, zone, { ...zone, x: 0.2 }] },
      { id: "sideboard", name: "Sideboard", size: [1.6, 0.45, 0.8], parts: [{ shape: "box", x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" }, zone, { ...zone, x: 0.2 }] },
    ],
  } as unknown as FurniturePack;
  setPacks([pack]);
  assert.ok(isCooktopZone(zone));
  assert.ok(!isCooktopZone({ ...zone, h: 0.4 }));
  assert.ok(isPackCooktop(packType("test.kitchen", "hob_80")));
  // only items named like a cooktop count (a round coaster on a sideboard is no hob)
  assert.ok(!isPackCooktop(packType("test.kitchen", "sideboard")));
  setPacks([]);
});

test("a cooktop low in a tall item (a fitted kitchen with wall units) marks its zones with glow", () => {
  const zone = { shape: "cyl" as const, x: -0.2, z: -0.2, w: 0.05, d: 0.1, y: 0.42, h: 0.0015, color: "#2a3142" };
  const body = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 0.42, color: "white" };
  const pack: FurniturePack = {
    format: "fp3dpack",
    version: 1,
    id: "test.fitted",
    name: "Küche",
    publisher: "t",
    licensee: null,
    items: [
      { id: "kitchen-hob-1", name: "Küche", size: [3, 0.62, 2.15], electric: true, parts: [body, { ...zone, glow: true }, { ...zone, x: 0.2, glow: true }] },
      // unmarked discs as low: no cooktop, as before
      { id: "kitchen-hob-2", name: "Küche", size: [3, 0.62, 2.15], electric: true, parts: [body, zone, { ...zone, x: 0.2 }] },
    ],
  } as unknown as FurniturePack;
  setPacks([pack]);
  assert.ok(isCooktopZone({ ...zone, glow: true }));
  assert.ok(!isCooktopZone(zone));
  // a glowing part that is no thin upright disc (a lamp's shade, a speaker's ring standing up) is no zone
  assert.ok(!isCooktopZone({ ...zone, glow: true, h: 0.3 }));
  assert.ok(!isCooktopZone({ ...zone, glow: true, axis: "z" }));
  assert.ok(isPackCooktop(packType("test.fitted", "kitchen-hob-1")));
  assert.ok(!isPackCooktop(packType("test.fitted", "kitchen-hob-2")));
  setPacks([]);
});

test("items outside the rooms stand on the ground beneath them, also when it lies lower than the floor (#708)", () => {
  const floor = { ...newFloor("eg", "EG", 0), rooms: [{ id: "r", name: "R", area_id: null, points: [[0, 0], [4, 0], [4, 3], [0, 3]], floor_material: "wood" }] } as Building["floors"][number];
  const item = (type: string, x: number) => ({ id: type, type, x, z: 1, w: 0.6, d: 0.6, h: 1, rotation: 0, variant: null }) as Furniture;
  setTerrain({ settings: { terrain: { level: -0.55 } } } as unknown as Building);
  try {
    // in the room on the floor, in the garden on the lowered ground
    assert.equal(mountBase(floor, item("waste_bin", 2)), 0);
    assert.equal(mountBase(floor, item("waste_bin", 6)), -0.55);
    // a wall cabinet keeps its own height outside too
    assert.equal(mountBase(floor, item("kitchen_wall", 6)), 1.45);
  } finally {
    setTerrain(null);
  }
});

test("a pack's sensor models follow any sensor, other pack items and built-ins do not (#810)", () => {
  assert.equal(isPackSensor("pack:mastershort.smarthome:motion_sensor"), true);
  assert.equal(isPackSensor("pack:mastershort.smarthome:door_contact"), true);
  assert.equal(isPackSensor("pack:mastershort.smarthome:presence_mmwave"), true);
  assert.equal(isPackSensor("pack:mastershort.smarthome:smart_plug"), false);
  assert.equal(isPackSensor("motion_sensor"), false);
});

test("an LED strip without a height of its own hangs under its room's ceiling (#1226)", () => {
  const room = (id: string, x0: number, x1: number, ceiling_height: number | null) => ({ id, name: id, area_id: null, points: [[x0, 0], [x1, 0], [x1, 4], [x0, 4]] as [number, number][], floor_material: "wood" as const, ceiling_height });
  const floor = { height: 4, rooms: [room("hall", 0, 4, 2.91), room("high", 4, 8, null)], furniture: [], outdoor: [] } as unknown as Parameters<typeof mountBase>[0];
  const strip = { type: "led_strip", h: 0.03, z: 2 };
  assert.ok(Math.abs(mountBase(floor, { ...strip, x: 2 }) - 2.84) < 1e-9, "under the room's own ceiling");
  assert.ok(Math.abs(mountBase(floor, { ...strip, x: 6 }) - 3.93) < 1e-9, "under the storey's height as before");
  assert.equal(mountBase(floor, { ...strip, x: 2, mount_y: 1.5 }), 1.5, "a height set by hand counts");
});

test("a plan's own items resolve like pack items, per plan shown, and stay when the packs change", () => {
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const stair = { id: "s1", name: { de: "Treppe", en: "Stairs" }, size: [1, 4, 2.8] as [number, number, number], hole: true, holes: [[[-0.5, -2], [0.5, -2], [0.5, 1]]] as [number, number][][], parts: [part] };
  const bench = { id: "b1", name: { en: "Bench" }, size: [2, 0.5, 0.5] as [number, number, number], parts: [part] };
  setPacks([pack]);
  setPlanItems("one", { s1: stair });
  setPlanItems("two", { b1: bench });
  assert.equal(packItem("pack:plan:s1"), stair);
  assert.equal(packItem("pack:plan:b1"), bench);
  assert.deepEqual(furnitureSize("pack:plan:s1"), [1, 4, 2.8]);
  assert.equal(packItemName(packItem("pack:plan:s1")!, "de"), "Treppe");
  // new packs: the plans' items stay; a pack's own items too
  setPacks([]);
  assert.equal(packItem("pack:plan:s1"), stair);
  setPacks([pack]);
  assert.ok(packItem("pack:demo.pack:tv") && packItem("pack:plan:b1"));
  // one plan gets another set, drops its items or is gone: the other plan's stay
  const wide = { ...stair, size: [1.2, 4, 2.8] as [number, number, number] };
  setPlanItems("one", { s1: wide });
  assert.equal(packItem("pack:plan:s1"), wide);
  setPlanItems("one", {});
  assert.equal(packItem("pack:plan:s1"), undefined);
  assert.equal(packItem("pack:plan:b1"), bench);
  setPlanItems("one", null);
  setPlanItems("two", undefined);
  assert.equal(packItem("pack:plan:b1"), undefined);
});

test("an item whose size its module sets keeps it: no size fields, no handles; every other item stays resizable", () => {
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const made = { id: "s1", name: { en: "Stairs" }, size: [1, 4, 2.8] as [number, number, number], fixed_size: true, parts: [part] };
  const free = { id: "b1", name: { en: "Bench" }, size: [2, 0.5, 0.5] as [number, number, number], parts: [part] };
  setPacks([pack]);
  setPlanItems("one", { s1: made, b1: free });
  assert.equal(fixedSize("pack:plan:s1"), true);
  assert.equal(fixedSize("pack:plan:b1"), false);
  assert.equal(fixedSize("pack:demo.pack:tv"), false);
  assert.equal(fixedSize("sofa"), false);
  // the item gone (the module's plan not shown): nothing is held fixed
  setPlanItems("one", null);
  assert.equal(fixedSize("pack:plan:s1"), false);
});

test("two plans with an item of the same id: the one shown last counts, the other comes back when it leaves", () => {
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const a = { id: "s1", name: { en: "A" }, size: [1, 1, 1] as [number, number, number], parts: [part] };
  const b = { id: "s1", name: { en: "B" }, size: [2, 2, 2] as [number, number, number], parts: [part] };
  setPlanItems("one", { s1: a });
  setPlanItems("two", { s1: b });
  assert.equal(packItem("pack:plan:s1"), b);
  // set again with another object, "one" is the last one shown
  setPlanItems("one", { s1: a });
  assert.equal(packItem("pack:plan:s1"), a);
  setPlanItems("one", null);
  assert.equal(packItem("pack:plan:s1"), b);
  setPlanItems("two", null);
  assert.equal(packItem("pack:plan:s1"), undefined);
});

test("showing a plan's items leaves the packs' version alone (nothing is drawn again for it)", () => {
  const before = packsVersion();
  const set = { x1: { id: "x1", name: { en: "X" }, size: [1, 1, 1] as [number, number, number], parts: [] } };
  setPlanItems("one", set);
  setPlanItems("one", set);
  setPlanItems("one", null);
  assert.equal(packsVersion(), before);
});
