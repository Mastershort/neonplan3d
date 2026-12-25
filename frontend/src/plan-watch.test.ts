import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding } from "./model.ts";
import { OtherPlans } from "./plan-watch.ts";
import type { HomeAssistant } from "./types.ts";

const settle = () => new Promise((ok) => setImmediate(ok));

test("a plan that failed while the page started is asked for again, a few times only (#1447)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  let failUntil = 1;
  const hass = {
    callWS: async () => {
      calls++;
      if (calls <= failUntil) throw new Error("not connected yet");
      return { building: emptyBuilding(), revision: 1 };
    },
    connection: { subscribeMessage: async () => async () => undefined },
  } as unknown as HomeAssistant;
  let updates = 0;
  const watch = new OtherPlans({ requestUpdate: () => updates++ } as never);
  watch.watch(hass, { plans: [{ id: "main" }, { id: "garage" }] as never[], planId: "main", building: null });
  await settle();
  assert.equal(watch.others.has("garage"), false);
  t.mock.timers.tick(3000);
  await settle();
  assert.equal(calls, 2);
  assert.equal(watch.others.has("garage"), true);
  assert.equal(updates, 1);

  // a plan that never answers is given up after five more tries
  calls = 0;
  failUntil = 1000;
  const lost = new OtherPlans({ requestUpdate: () => undefined } as never);
  lost.watch(hass, { plans: [{ id: "main" }, { id: "shed" }] as never[], planId: "main", building: null });
  for (let i = 0; i < 10; i++) {
    await settle();
    t.mock.timers.tick(3000);
  }
  await settle();
  assert.equal(calls, 6);
});
