import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlan, restoreBackup, RESTORE_WHOLE_MAX, saveBuilding, SAVE_WHOLE_MAX } from "./api.ts";
import { emptyBuilding } from "./model.ts";
import type { HomeAssistant } from "./types.ts";

function fakeHass(fail: string[] = []) {
  const sent: Record<string, unknown>[] = [];
  const hass = {
    callWS: async (msg: Record<string, unknown>) => {
      sent.push(msg);
      if (msg.type === "neonplan3d/backup/import") return { revision: 2, building: msg.building, packs: (msg.packs as unknown[]).length, skipped: [] };
      const id = (JSON.parse(msg.pack as string) as { payload: { id: string } }).payload.id;
      if (fail.includes(id)) throw { code: "wrong_instance" };
      return { id };
    },
  } as unknown as HomeAssistant;
  return { hass, sent };
}

const pack = (id: string, size: number) => ({ id, name: id, source: { id, blob: "x".repeat(size) }, signature: { key: "k", value: "v" } }) as never;

test("a small backup is restored in one message, as before", async () => {
  const { hass, sent } = fakeHass();
  const res = await restoreBackup(hass, { building: emptyBuilding(), packs: [pack("a", 100), pack("b", 100)] });
  assert.equal(sent.length, 1);
  assert.equal(res.packs, 2);
});

test("a backup too large for one message sends the plan first and every pack on its own (#1213)", async () => {
  const { hass, sent } = fakeHass(["b"]);
  const big = Math.ceil(RESTORE_WHOLE_MAX / 2);
  const res = await restoreBackup(hass, { building: emptyBuilding(), packs: [pack("a", big), pack("b", big), pack("c", big), { id: "bare", name: "bare" } as never] });
  assert.deepEqual(sent.map((m) => m.type), ["neonplan3d/backup/import", "neonplan3d/packs/import", "neonplan3d/packs/import", "neonplan3d/packs/import"]);
  assert.deepEqual(sent[0].packs, []);
  assert.ok(sent.every((m) => JSON.stringify(m).length <= RESTORE_WHOLE_MAX));
  assert.equal(res.packs, 2);
  assert.deepEqual(res.skipped, [{ id: "b", reason: "wrong_instance" }, { id: "bare", reason: "unsigned" }]);
});

test("a plan too large for one message is saved in pieces of its text; an older backend gets it whole (#1482)", async () => {
  const building = emptyBuilding();
  (building as unknown as { bulk: string }).bulk = "ä\"".repeat(SAVE_WHOLE_MAX / 2);
  const text = JSON.stringify(building);
  const sent: Record<string, unknown>[] = [];
  const knows = { parts: true };
  const hass = {
    callWS: async (msg: Record<string, unknown>) => {
      sent.push(msg);
      if (msg.type === "neonplan3d/building/save") return { revision: 5 };
      if (!knows.parts) throw { code: "unknown_command" };
      return msg.index === (msg.total as number) - 1 ? { revision: 7 } : { received: (msg.index as number) + 1 };
    },
  } as unknown as HomeAssistant;

  assert.equal(await saveBuilding(hass, building, undefined, 3), 7);
  assert.ok(sent.length > 1 && sent.every((m) => m.type === "neonplan3d/building/save_part" && m.base_revision === 3 && m.total === sent.length));
  assert.equal(sent.map((m) => m.chunk).join(""), text);
  // every message stays far below 4 MiB in bytes, escaped quotes and umlauts counted
  assert.ok(sent.every((m) => new TextEncoder().encode(JSON.stringify(m)).length < 3_000_000));

  // a small plan goes in one message as always
  sent.length = 0;
  assert.equal(await saveBuilding(hass, emptyBuilding(), undefined, 3), 5);
  assert.deepEqual(sent.map((m) => m.type), ["neonplan3d/building/save"]);

  // a backend from before the pieces: one try, then the whole plan
  sent.length = 0;
  knows.parts = false;
  assert.equal(await saveBuilding(hass, building), 5);
  assert.deepEqual(sent.map((m) => m.type), ["neonplan3d/building/save_part", "neonplan3d/building/save"]);
});

/** A plan whose text is longer than one message takes. */
function largeBuilding() {
  const b = emptyBuilding();
  (b as unknown as { note: string }).note = "ä\"".repeat(RESTORE_WHOLE_MAX / 2 + 10);
  return b;
}

test("a backup whose plan alone is too large is restored in pieces, its packs one by one (#1482)", async () => {
  const sent: Record<string, unknown>[] = [];
  const knows = { parts: true };
  const hass = {
    callWS: async (msg: Record<string, unknown>) => {
      sent.push(msg);
      if (msg.type === "neonplan3d/backup/import") return { revision: 2, building: msg.building, packs: 0, skipped: [] };
      if (msg.type === "neonplan3d/backup/import_part") {
        if (!knows.parts) throw { code: "unknown_command" };
        return msg.index === (msg.total as number) - 1 ? { revision: 3, building: emptyBuilding(), packs: 0, skipped: [] } : { received: 1 };
      }
      return { id: "a" };
    },
  } as unknown as HomeAssistant;
  const building = largeBuilding();
  const res = await restoreBackup(hass, { building, packs: [pack("a", 100)] });
  const parts = sent.filter((m) => m.type === "neonplan3d/backup/import_part");
  assert.ok(parts.length > 1 && parts.every((m) => m.total === parts.length));
  assert.deepEqual(JSON.parse(parts.map((m) => m.chunk).join("")), { building, packs: [] });
  assert.ok(sent.every((m) => new TextEncoder().encode(JSON.stringify(m)).length < 3_000_000));
  assert.equal(sent.filter((m) => m.type === "neonplan3d/backup/import").length, 0);
  assert.equal(sent.at(-1)?.type, "neonplan3d/packs/import");
  assert.deepEqual([res.revision, res.packs], [3, 1]);

  // without packs too (it went whole before and the connection dropped)
  sent.length = 0;
  await restoreBackup(hass, { building });
  assert.ok(sent.length > 1 && sent.every((m) => m.type === "neonplan3d/backup/import_part"));

  // a backend from before the pieces: one try, then the plans whole as before
  sent.length = 0;
  knows.parts = false;
  await restoreBackup(hass, { building });
  assert.deepEqual(sent.map((m) => m.type), ["neonplan3d/backup/import_part", "neonplan3d/backup/import"]);
});

test("a plan from a large file is made empty and then saved in pieces; a failed save takes the empty plan away (#1482)", async () => {
  const sent: Record<string, unknown>[] = [];
  const state = { fail: false };
  const hass = {
    callWS: async (msg: Record<string, unknown>) => {
      sent.push(msg);
      if (msg.type === "neonplan3d/plans/create") return { plan: "p1" };
      if (msg.type === "neonplan3d/building/save_part") {
        if (state.fail) throw { code: "invalid_format" };
        return msg.index === (msg.total as number) - 1 ? { revision: 1 } : { received: 1 };
      }
      return {};
    },
  } as unknown as HomeAssistant;
  const building = largeBuilding();
  assert.equal(await createPlan(hass, "Big", { building }), "p1");
  assert.equal(sent[0].type, "neonplan3d/plans/create");
  assert.ok(!("building" in sent[0]));
  assert.ok(sent.slice(1).every((m) => m.type === "neonplan3d/building/save_part" && m.plan === "p1"));
  assert.deepEqual(JSON.parse(sent.slice(1).map((m) => m.chunk).join("")), building);

  // a small one goes with the create, as always
  sent.length = 0;
  await createPlan(hass, "Small", { building: emptyBuilding() });
  assert.deepEqual(sent.map((m) => m.type), ["neonplan3d/plans/create"]);
  assert.ok("building" in sent[0]);

  sent.length = 0;
  state.fail = true;
  await assert.rejects(createPlan(hass, "Big", { building }));
  assert.equal(sent.at(-1)?.type, "neonplan3d/plans/delete");
});
