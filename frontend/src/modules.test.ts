import assert from "node:assert/strict";
import { test } from "node:test";
import { clearModules, isPreviewPage, loadedModules, MODULE_API, moduleFurnitureFields, moduleLibraryEntries, moduleMenuSheets, modulePages, moduleRoomFields, moduleRoomSheets, moduleSettings, modulesWithSettings, moduleVoice, moduleWaits, registerModule, syncModules, type ModuleHost } from "./modules.ts";

const host = {
  api: MODULE_API,
  hass: () => ({}) as never,
  building: () => null,
  language: () => "de",
  devices: () => [],
  findDevice: () => null,
  openings: () => [],
  energy: () => null,
  consumers: () => [{ id: "switch.a", entity: "sensor.a_w", name: "Waschmaschine", watts: 430 }],
} as ModuleHost;

test("voice modules are asked in turn; the first answer wins, a failing one is skipped", async () => {
  clearModules();
  registerModule({ api: MODULE_API, id: "broken", voice: () => { throw new Error("boom"); } });
  registerModule({ api: MODULE_API, id: "quiet", voice: () => null });
  registerModule({ api: MODULE_API, id: "answers", voice: (s, h) => (s.includes("strom") ? { text: `${h.consumers()[0].name}: ${h.consumers()[0].watts} W`, highlight: ["switch.a"] } : null) });
  assert.deepEqual(loadedModules().map((m) => m.id), ["broken", "quiet", "answers"]);
  const a = await moduleVoice("was zieht strom", host);
  assert.equal(a?.text, "Waschmaschine: 430 W");
  assert.deepEqual(a?.highlight, ["switch.a"]);
  assert.equal(await moduleVoice("wie spät ist es", host), null);
  clearModules();
  assert.equal(loadedModules().length, 0);
});

test("only module code an admin approved is fetched and run", async () => {
  clearModules();
  const asked: string[] = [];
  const hass = { callWS: async (msg: { pack_id: string }) => (asked.push(msg.pack_id), Promise.reject(new Error("not_approved"))) } as never;
  await syncModules(hass, [
    { id: "a", module: { api: MODULE_API, kind: "voice" } },
    { id: "b", module: { api: MODULE_API, kind: "voice", approved: false } },
  ]);
  assert.deepEqual(asked, []);
  assert.equal(moduleWaits({ module: { approved: false } }), true);
  assert.equal(moduleWaits({ module: { approved: true }, pending: { release: 2 } }), true);
  assert.equal(moduleWaits({ module: { approved: true } }), false);
  assert.equal(moduleWaits({}), false);
});

test("a module's fields on a piece of furniture and its own settings; a failing module adds none", () => {
  clearModules();
  registerModule({ api: MODULE_API, id: "broken", furnitureFields: () => { throw new Error("boom"); }, settings: () => { throw new Error("boom"); } });
  registerModule({ api: MODULE_API, id: "setup", furnitureFields: (_h, f) => (f.type === "radiator" ? [{ kind: "heading", text: "Heizkörper" }] : []), settings: () => [{ kind: "text", text: "Demo" }] });
  const radiator = { id: "r1", type: "radiator", x: 0, z: 0, rotation: 0, w: 1, d: 0.1, h: 0.6, variant: null };
  assert.deepEqual(moduleFurnitureFields(host, radiator), [{ kind: "heading", text: "Heizkörper" }]);
  assert.deepEqual(moduleFurnitureFields(host, { ...radiator, type: "sofa" }), []);
  assert.deepEqual(moduleSettings("setup", host), [{ kind: "text", text: "Demo" }]);
  assert.deepEqual(moduleSettings("broken", host), []);
  assert.deepEqual(moduleSettings("missing", host), []);
  clearModules();
});

test("modules offer sheets in a room and in the ⭐ menu, fields in a room's form, settings for the ⚙ menu", () => {
  clearModules();
  registerModule({
    api: MODULE_API,
    id: "test.sheets",
    roomSheets: (_h, place) => [{ id: "a", icon: "📢", title: place.roomId }],
    menuSheets: () => [{ id: "a", icon: "📢", title: "menu" }],
    roomFields: (_h, room) => [{ kind: "text", text: room.name }],
    settings: () => [{ kind: "lines", label: "Sätze", value: ["x"], set: () => {} }],
  });
  registerModule({ api: MODULE_API, id: "test.broken", roomSheets: () => { throw new Error("no"); } });
  const host = {} as ModuleHost;
  assert.deepEqual(moduleRoomSheets(host, { floorId: "eg", roomId: "kids" }).map((s) => s.title), ["kids"]);
  assert.deepEqual(moduleMenuSheets(host).map((s) => s.title), ["menu"]);
  assert.deepEqual(moduleRoomFields(host, { id: "r", name: "Bad", points: [] } as never, {} as never), [{ kind: "text", text: "Bad" }]);
  assert.deepEqual(modulesWithSettings(), ["test.sheets"]);
  clearModules();
});

test("modules offer entries in the furniture library; a failing module offers none", () => {
  clearModules();
  let tapped = 0;
  registerModule({ api: MODULE_API, id: "test.lib", libraryEntries: () => [{ label: "Made to measure", kind: "stairs", picture: "stairs", onTap: () => void tapped++ }] });
  registerModule({ api: MODULE_API, id: "test.broken", libraryEntries: () => { throw new Error("no"); } });
  const entries = moduleLibraryEntries({} as ModuleHost);
  assert.deepEqual(entries.map((e) => [e.label, e.kind, e.picture]), [["Made to measure", "stairs", "stairs"]]);
  entries[0].onTap();
  assert.equal(tapped, 1);
  clearModules();
  assert.deepEqual(moduleLibraryEntries({} as ModuleHost), []);
});

test("a page may hold content the module draws itself: the host hands it an element and the module fills it", () => {
  clearModules();
  const mounted: (string | undefined)[] = [];
  registerModule({
    api: MODULE_API,
    id: "test.custom",
    pages: () => [{ id: "test.custom/main", title: "Eigenes", fields: [{ kind: "custom", key: "test.custom/view", mount: (el) => void mounted.push(el ? el.tagName : undefined) }] }],
  });
  const [p] = modulePages({} as ModuleHost);
  const f = p.fields[0];
  assert.equal(f.kind, "custom");
  if (f.kind !== "custom") return;
  assert.equal(f.key, "test.custom/view");
  // what the editor does: an element while the field is shown, undefined when it goes
  f.mount({ tagName: "DIV" } as HTMLElement);
  f.mount(undefined);
  assert.deepEqual(mounted, ["DIV", undefined]);
  clearModules();
});

test("modules add pages of their own to the settings, with an item to show in 3D; a failing module adds none", () => {
  clearModules();
  const item = { id: "stair-1", name: { de: "Treppe" }, size: [1, 4, 3] as [number, number, number], parts: [] };
  registerModule({ api: MODULE_API, id: "test.workshop", pages: () => [{ id: "test.workshop/main", title: "Werkstatt", fields: [{ kind: "input", label: "Name", value: "Treppe", set: () => {} }], preview: item }] });
  registerModule({ api: MODULE_API, id: "test.broken", pages: () => { throw new Error("no"); } });
  const pages = modulePages({} as ModuleHost);
  assert.deepEqual(pages.map((p) => [p.id, p.title, p.fields[0].kind, p.preview?.id]), [["test.workshop/main", "Werkstatt", "input", "stair-1"]]);
  clearModules();
  assert.deepEqual(modulePages({} as ModuleHost), []);
});

test("a module whose pack came as a preview reads host.preview; every other module sees the host unchanged", async () => {
  clearModules();
  const seen: Record<string, unknown> = {};
  const page = (id: string) => () => [{ id: `${id}/main`, title: id, fields: [] }];
  registerModule({ api: MODULE_API, id: "kit", pages: page("kit"), settings: (h) => ((seen.kitSettings = h.preview), []), voice: (_s, h) => ((seen.kitVoice = h.preview), null) }, 1, true);
  registerModule({ api: MODULE_API, id: "full", pages: page("full"), settings: (h) => ((seen.full = h), []), voice: () => null });
  const pages = modulePages(host);
  assert.deepEqual(pages.map((p) => [p.id, isPreviewPage(p)]), [["kit/main", true], ["full/main", false]]);
  moduleSettings("kit", host);
  moduleSettings("full", host);
  await moduleVoice("hallo", host);
  assert.equal(seen.kitSettings, true);
  assert.equal(seen.kitVoice, true);
  // a preview module cannot change the plan, whatever its code does: its updateBuilding never reaches the host's
  let writes = 0;
  const writing = { ...host, updateBuilding: () => void writes++ };
  registerModule({ api: MODULE_API, id: "kit", settings: (h) => (h.updateBuilding?.(() => {}), []) }, 1, true);
  registerModule({ api: MODULE_API, id: "full", settings: (h) => (h.updateBuilding?.(() => {}), []) });
  moduleSettings("kit", writing);
  assert.equal(writes, 0);
  moduleSettings("full", writing);
  assert.equal(writes, 1);
  registerModule({ api: MODULE_API, id: "full", pages: page("full"), settings: (h) => ((seen.full = h), []), voice: () => null });
  moduleSettings("full", host);
  // a full module gets the very same host object (no wrapper), and the preview host still answers everything else
  assert.equal(seen.full, host);
  assert.equal(host.preview, undefined);
  clearModules();
});

test("a preview module that was bought (same release, no preview flag) is no preview any more", async () => {
  clearModules();
  registerModule({ api: MODULE_API, id: "kit", settings: (h) => [{ kind: "text", text: h.preview ? "preview" : "full" }] }, 3, true);
  const hass = { callWS: async () => { throw new Error("not fetched again"); } } as never;
  await syncModules(hass, [{ id: "kit", release: 3, module: { api: MODULE_API, kind: "stage", approved: true } }]);
  assert.deepEqual(moduleSettings("kit", host), [{ kind: "text", text: "full" }]);
  await syncModules(hass, [{ id: "kit", release: 3, preview: true, module: { api: MODULE_API, kind: "stage", approved: true } }]);
  assert.deepEqual(moduleSettings("kit", host), [{ kind: "text", text: "preview" }]);
  clearModules();
});
