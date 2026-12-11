import assert from "node:assert/strict";
import { test } from "node:test";
import { TimeTravel } from "./load-timetravel.ts";
import { clearModules, MODULE_API, registerModule } from "./modules.ts";
import type { StartOptions, TimeTravelSession } from "./timetravel/types.ts";

const opts = {} as Omit<StartOptions, "onChange" | "onExit">;
// the build sets the bundle hash; the import of the bundle then simply fails here
(globalThis as Record<string, unknown>).__FP3D_TIMETRAVEL_HASH__ = "test";

test("a module that brings the time travel starts it in place of the built-in bundle", async () => {
  clearModules();
  const session = { hass: null, dispose: () => {} } as unknown as TimeTravelSession;
  let got: StartOptions | null = null;
  registerModule({ api: MODULE_API, id: "mastershort.pro_timetravel", timeTravel: { startTimeTravel: (o) => ((got = o), session) } });
  let updates = 0;
  const tt = new TimeTravel({ requestUpdate: () => updates++ });
  tt.start(opts);
  assert.equal(tt.starting, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(tt.session, session);
  assert.equal(tt.starting, false);
  assert.ok(updates > 0);
  // the session can end itself through the host
  assert.equal(typeof got!.onExit, "function");
  got!.onExit();
  assert.equal(tt.session, null);
  clearModules();
});

test("a module whose time travel fails to start leaves it to the built-in bundle", async () => {
  clearModules();
  const warn = console.warn;
  const error = console.error;
  const said: string[] = [];
  console.warn = (m: string) => said.push(`warn ${m}`);
  console.error = (m: string) => said.push(`error ${m}`);
  try {
    registerModule({ api: MODULE_API, id: "mastershort.pro_timetravel", timeTravel: { startTimeTravel: () => { throw new Error("broken"); } } });
    const tt = new TimeTravel({ requestUpdate: () => {} });
    tt.start(opts);
    await new Promise((r) => setTimeout(r, 100));
    // no session from the module; the built-in bundle was asked for (it cannot be imported in a test)
    assert.equal(tt.session, null);
    assert.ok(said.some((m) => m.startsWith("warn") && /built-in one takes over/.test(m)), said.join(" | "));
    assert.ok(said.some((m) => m.startsWith("error") && /failed to load/.test(m)), said.join(" | "));
  } finally {
    console.warn = warn;
    console.error = error;
    clearModules();
  }
});

test("without a module the built-in bundle loads as before", async () => {
  clearModules();
  const error = console.error;
  console.error = () => {};
  try {
    const tt = new TimeTravel({ requestUpdate: () => {} });
    tt.start(opts);
    assert.equal(tt.starting, true);
    tt.stop();
    await new Promise((r) => setTimeout(r, 100));
  } finally {
    console.error = error;
  }
});
