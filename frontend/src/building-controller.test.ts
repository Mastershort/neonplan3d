import assert from "node:assert/strict";
import { test } from "node:test";
import { BuildingController, choosePlan, compareVersions, draftKey, nextPackEnd, startView } from "./building-controller.ts";
import { emptyBuilding, newFloor, type Building } from "./model.ts";
import { packItem } from "./packs.ts";
import type { HomeAssistant } from "./types.ts";

test("versions compare numerically, so 1.10.1 is newer than 1.9.2", () => {
  assert.ok(compareVersions("1.10.1", "1.9.2") > 0);
  assert.ok(compareVersions("1.9.2", "1.10.0") < 0);
  assert.equal(compareVersions("1.10.0", "1.10.0"), 0);
  assert.ok(compareVersions("2.0.0", "1.99.99") > 0);
});

test("a plan that is gone (in the bin, a card of a deleted one) shows the main plan", () => {
  const plans = [{ id: "main" }, { id: "pgarage" }];
  assert.equal(choosePlan("pgarage", plans), "pgarage");
  assert.equal(choosePlan("pgone", plans), "main");
  assert.equal(choosePlan(null, plans), "main");
  // an older backend lists no plans: only the main one
  assert.equal(choosePlan("pgarage", []), "main");
  assert.equal(draftKey("main"), "neonplan3d.unsaved");
  assert.equal(draftKey("pgarage"), "neonplan3d.unsaved.pgarage");
});

/** A backend with two plans: what was asked and saved, and the subscriptions per plan. */
function fakeHass() {
  const named = (name: string): Building => ({ ...emptyBuilding(), floors: [newFloor("f1", name, 0)] });
  const plans: Record<string, { building: Building; revision: number }> = {
    main: { building: named("Haus"), revision: 1 },
    pgarage: { building: named("Garage"), revision: 1 },
  };
  const calls: Record<string, unknown>[] = [];
  const subs: { msg: Record<string, unknown>; cb: (ev: unknown) => void }[] = [];
  const hass = {
    async callWS(msg: Record<string, unknown>) {
      calls.push(msg);
      const plan = (msg.plan as string) ?? "main";
      switch (msg.type) {
        case "neonplan3d/plans/list":
          return { plans: Object.keys(plans).map((id) => ({ id, name: id, icon: null, site: null })), trash: [], locate_plan: "main" };
        case "neonplan3d/packs/list":
          return { packs: [] };
        case "neonplan3d/building/get":
          return { building: plans[plan].building, revision: plans[plan].revision, plan };
        case "neonplan3d/building/save":
          if (typeof msg.base_revision === "number" && msg.base_revision !== plans[plan].revision) throw { code: "stale_plan", message: "saved elsewhere" };
          plans[plan] = { building: msg.building as Building, revision: plans[plan].revision + 1 };
          return { revision: plans[plan].revision };
        default:
          return {};
      }
    },
    connection: {
      async subscribeMessage(cb: (ev: unknown) => void, msg: Record<string, unknown>) {
        const sub = { msg, cb };
        subs.push(sub);
        return async () => {
          subs.splice(subs.indexOf(sub), 1);
        };
      },
    },
  } as unknown as HomeAssistant;
  return { hass, plans, calls, subs };
}

function host() {
  return { addController() {}, removeController() {}, requestUpdate() {}, updateComplete: Promise.resolve(true) };
}

test("switching plans saves the open edits to their own plan first, then follows the new one", async () => {
  (globalThis as { window?: unknown }).window ??= new EventTarget();
  const { hass, plans, calls, subs } = fakeHass();
  const c = new BuildingController(host() as never);
  c.setHass(hass);
  await c.switchPlan("pgarage");
  c.hostConnected();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.planId, "pgarage");
  assert.equal(c.building?.floors[0].name, "Garage");

  // an edit in the garage, then off to the house before the save was due
  const edited = structuredClone(c.building!);
  edited.floors[0].name = "Werkstatt";
  c.edit(edited);
  await c.switchPlan("main");
  assert.equal(plans.pgarage.building.floors[0].name, "Werkstatt");
  assert.equal(plans.main.building.floors[0].name, "Haus");
  assert.equal(c.building?.floors[0].name, "Haus");
  // the main plan is asked for without naming it (an older backend does not know the field)
  const save = calls.find((m) => m.type === "neonplan3d/building/save")!;
  assert.equal(save.plan, "pgarage");
  assert.ok(calls.filter((m) => m.type === "neonplan3d/building/get").some((m) => !("plan" in m)));
  // one building subscription, the new plan's
  const followed = subs.filter((s) => s.msg.type === "neonplan3d/building/subscribe");
  assert.equal(followed.length, 1);
  assert.equal(followed[0].msg.plan, undefined);
  c.hostDisconnected();
});

test("an edit made on an older plan does not overwrite one saved elsewhere meanwhile; it waits as a draft (#1059)", async () => {
  (globalThis as { window?: unknown }).window ??= new EventTarget();
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const { hass, plans, calls } = fakeHass();
  const c = new BuildingController(host() as never);
  c.setHass(hass);
  c.hostConnected();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.building?.floors[0].name, "Haus");
  // the PC saves meanwhile; this device (asleep) did not hear of it
  plans.main = { building: { ...plans.main.building, floors: [newFloor("f1", "Neuer Stand", 0)] }, revision: 2 };
  const edited = structuredClone(c.building!);
  edited.floors[0].name = "Alter Stand geändert";
  c.edit(edited);
  await c.flush();
  // refused: the newer plan stays and is shown, the edit waits as a draft
  assert.equal(plans.main.building.floors[0].name, "Neuer Stand");
  assert.equal(c.building?.floors[0].name, "Neuer Stand");
  assert.equal(c.draft?.conflict, true);
  assert.equal(c.draft?.building.floors[0].name, "Alter Stand geändert");
  assert.equal(c.saveState, "idle");
  assert.equal(calls.filter((m) => m.type === "neonplan3d/building/save")[0].base_revision, 1);
  // taken over on purpose: saved over the newer plan
  c.restoreDraft();
  await c.flush();
  assert.equal(plans.main.building.floors[0].name, "Alter Stand geändert");
  assert.equal(plans.main.revision, 3);
  c.hostDisconnected();
});

test("a page coming back to an unchanged plan keeps the plan it has: nothing is built again (#1386)", async () => {
  (globalThis as { window?: unknown }).window ??= new EventTarget();
  const doc = new EventTarget() as EventTarget & { visibilityState: string };
  doc.visibilityState = "visible";
  const had = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = doc;
  try {
    const { hass, plans, calls } = fakeHass();
    const c = new BuildingController(host() as never);
    c.setHass(hass);
    c.hostConnected();
    await new Promise((r) => setTimeout(r, 10));
    const first = c.building;
    assert.ok(first);
    const asked = () => calls.filter((m) => m.type === "neonplan3d/building/get").length;
    const before = asked();
    doc.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(asked(), before + 1, "it asks again");
    assert.equal(c.building, first, "the same plan object");
    // saved elsewhere meanwhile: the new plan is taken
    plans.main = { building: { ...plans.main.building, floors: [newFloor("f1", "Neu", 0)] }, revision: plans.main.revision + 1 };
    doc.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(c.building?.floors[0].name, "Neu");
    c.hostDisconnected();
  } finally {
    (globalThis as { document?: unknown }).document = had;
  }
});

test("the items a plan carries itself are known as soon as the plan is loaded, edited or switched", async () => {
  (globalThis as { window?: unknown }).window ??= new EventTarget();
  const { hass, plans } = fakeHass();
  const part = { shape: "box" as const, x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "wood" };
  const item = (id: string, w: number) => ({ id, name: { en: id }, size: [w, 1, 1] as [number, number, number], parts: [part] });
  plans.main.building.settings.items = { haus1: item("haus1", 1) };
  const c = new BuildingController(host() as never);
  c.setHass(hass);
  c.hostConnected();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(packItem("pack:plan:haus1")?.size, [1, 1, 1]);
  // an edit (a module made another item and dropped the old one) shows before it is saved
  const edited = structuredClone(c.building!);
  edited.settings.items = { haus2: item("haus2", 2) };
  c.edit(edited);
  assert.equal(packItem("pack:plan:haus1"), undefined);
  assert.deepEqual(packItem("pack:plan:haus2")?.size, [2, 1, 1]);
  // another plan: its items, not the house's
  await c.switchPlan("pgarage");
  assert.equal(packItem("pack:plan:haus2"), undefined);
  await c.switchPlan("main");
  assert.deepEqual(packItem("pack:plan:haus2")?.size, [2, 1, 1]);
  c.hostDisconnected();
});

test("a card put up anew on the same page shows the plan the page had at once, before asking again (#1386)", async () => {
  (globalThis as { window?: unknown }).window ??= new EventTarget();
  const { hass, plans } = fakeHass();
  const a = new BuildingController(host() as never);
  a.setHass(hass);
  a.hostConnected();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.building?.floors[0].name, "Haus");
  a.hostDisconnected();
  // the dashboard rebuilt after the screen woke: a new card, the same plan
  const b = new BuildingController(host() as never);
  b.setHass(hass);
  b.hostConnected();
  assert.equal(b.building?.floors[0].name, "Haus", "shown at once");
  assert.notEqual(b.building, a.building, "its own copy");
  const shown = b.building;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(b.building, shown, "unchanged plan: the same object, nothing built again");
  b.hostDisconnected();
  // saved elsewhere while no card was there: the next card shows the kept plan first, then the new one
  plans.main = { building: { ...plans.main.building, floors: [newFloor("f1", "Neu", 0)] }, revision: plans.main.revision + 1 };
  const c = new BuildingController(host() as never);
  c.setHass(hass);
  c.hostConnected();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.building?.floors[0].name, "Neu");
  c.hostDisconnected();
});

test("an open screen asks for the packs again a minute after the next trial pack ends; bought packs never end", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.equal(nextPackEnd([{}, { valid_until: null }], now), null);
  assert.equal(nextPackEnd([{ valid_until: "2026-12-04T13:00:00Z" }, { valid_until: "2026-12-04T12:30:00Z" }, {}], now), 31 * 60_000);
  // already over (the integration drops it): in a minute; far away: a day at a time
  assert.equal(nextPackEnd([{ valid_until: "2026-12-04T11:00:00Z" }], now), 60_000);
  assert.equal(nextPackEnd([{ valid_until: "2026-12-11T12:00:00Z" }], now), 86_400_000);
});

test("the panel opens where it was left: a remembered property view, else a plan; a link wins", () => {
  assert.deepEqual(startView(null, "site"), { plan: "site", site: true });
  assert.deepEqual(startView(null, "p33842fea8e"), { plan: "p33842fea8e", site: false });
  assert.deepEqual(startView(null, null), { plan: null, site: false });
  assert.deepEqual(startView("p33842fea8e", "site"), { plan: "p33842fea8e", site: false });
  assert.deepEqual(startView("site", "p33842fea8e"), { plan: "site", site: true });
  // the property view shows over the main plan
  assert.equal(choosePlan("site", [{ id: "main" }, { id: "p33842fea8e" }]), "main");
});
