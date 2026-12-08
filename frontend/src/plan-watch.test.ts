import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding } from "./model.ts";
import { OtherPlans } from "./plan-watch.ts";
import type { HomeAssistant } from "./types.ts";

test("a plan that failed to load while the page started is asked for again: the property does not wait for good", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const hass = {
    callWS: async () => {
      calls++;
      if (calls === 1) throw new Error("not connected yet");
      return { building: emptyBuilding(), revision: 1 };
    },
    connection: { subscribeMessage: async () => async () => undefined },
  } as unknown as HomeAssistant;
  let updates = 0;
  const watch = new OtherPlans({ requestUpdate: () => updates++ } as never);
  const shown = { plans: [{ id: "main" }, { id: "garage" }] as never[], planId: "main", building: null };
  watch.watch(hass, shown);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(watch.others.has("garage"), false);
  t.mock.timers.tick(3000);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(calls, 2);
  assert.equal(watch.others.has("garage"), true);
  assert.equal(updates, 1);
});
