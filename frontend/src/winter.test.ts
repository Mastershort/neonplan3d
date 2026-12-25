import assert from "node:assert/strict";
import { test } from "node:test";
import { setPacks } from "./packs.ts";
import { emptyBuilding, newFloor, type Building } from "./model.ts";
import { fireworkNow, lastSnowfall, lawnSnow, loadSnowHistory, roofLightsOn, snowLevel } from "./winter.ts";
import type { HomeAssistant } from "./types.ts";

// the pack unlocks the feature
setPacks([{ id: "mastershort.fun_winter", name: "Winter", publisher: "Mastershort", licensee: null, items: [], features: ["fun_winter"] } as never]);

const plan = (winter: Building["settings"]["winter"] = {}): Building => {
  const b = emptyBuilding();
  b.settings.winter = winter;
  b.floors = [{ ...newFloor("eg", "EG", 0), outdoor: [{ id: "lawn", type: "lawn", points: [[0, 0], [5, 0], [5, 5], [0, 5]] }] } as never];
  return b;
};
const hass = (states: Record<string, { state: string; attributes?: Record<string, unknown> }>) => ({ states }) as unknown as HomeAssistant;
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test("winter: the fairy lights shine with their switch, else at night from the first Sunday of Advent to 6 January", () => {
  const night = hass({ "sun.sun": { state: "below_horizon" } });
  assert.equal(roofLightsOn(night, plan(), new Date(2026, 10, 28, 20)), false, "before Advent");
  assert.equal(roofLightsOn(night, plan(), new Date(2026, 11, 2, 20)), true);
  assert.equal(roofLightsOn(hass({ "sun.sun": { state: "above_horizon" } }), plan(), new Date(2026, 11, 2, 12)), false, "by day");
  assert.equal(roofLightsOn(night, plan({ roof_lights: false }), new Date(2026, 11, 2, 20)), false);
  // with a switch of their own: whenever it is on, also in July
  assert.equal(roofLightsOn(hass({ "light.aussen": { state: "on" } }), plan({ roof_entity: "light.aussen" }), new Date(2026, 6, 1)), true);
  assert.equal(roofLightsOn(hass({ "light.aussen": { state: "off" } }), plan({ roof_entity: "light.aussen" }), new Date(2026, 11, 24, 20)), false);
});

test("winter: snow lies while it snows, stays while it freezes and melts within six hours of a thaw", () => {
  const store = memory();
  const t0 = new Date(2026, 11, 10, 8).getTime();
  const w = (state: string, temperature: number) => hass({ "weather.home": { state, attributes: { temperature } } });
  assert.equal(snowLevel(w("cloudy", -3), plan(), "weather.home", t0, store), 0, "never snowed");
  assert.equal(snowLevel(w("snowy", -1), plan(), "weather.home", t0, store), 1);
  assert.equal(snowLevel(w("cloudy", -3), plan(), "weather.home", t0 + 20 * 3600_000, store), 1, "frozen the next day");
  assert.equal(snowLevel(w("sunny", 5), plan(), "weather.home", t0 + 3 * 3600_000, store), 0.5, "half gone after three warm hours");
  assert.equal(snowLevel(w("sunny", 5), plan(), "weather.home", t0 + 7 * 3600_000, store), 0);
  assert.equal(snowLevel(w("snowy", -1), plan({ snow: false }), "weather.home", t0, store), 0, "switched off");
  assert.equal(lawnSnow(plan(), 1).length, 1);
  assert.equal(lawnSnow(plan(), 0).length, 0);
});

test("winter: the firework flies from a minute before midnight on New Year's Eve until ten past", () => {
  assert.deepEqual(
    [new Date(2026, 11, 31, 23, 58), new Date(2026, 11, 31, 23, 59), new Date(2027, 0, 1, 0, 9), new Date(2027, 0, 1, 0, 10)].map((d) => fireworkNow(plan(), d)),
    [false, true, true, false],
  );
  assert.equal(fireworkNow(plan({ firework: false }), new Date(2027, 0, 1, 0, 1)), false);
});

test("winter: when it last snowed comes from the weather entity's history, the same on every device (#1322)", async () => {
  const t0 = new Date(2026, 11, 10, 8).getTime();
  const at = (h: number) => (t0 + h * 3600_000) / 1000;
  // snow from 02:00 to 05:00, cloudy since; a snowfall still going on ends "now"
  const rows = [{ s: "cloudy", lu: at(-30) }, { s: "snowy", lu: at(-6) }, { s: "cloudy", lu: at(-3) }];
  assert.equal(lastSnowfall(rows, t0), t0 - 3 * 3600_000);
  assert.equal(lastSnowfall([{ s: "snowy-rainy", lu: at(-1) }], t0), t0);
  assert.equal(lastSnowfall([{ s: "sunny", lu: at(-1) }], t0), 0);

  const calls: unknown[] = [];
  const frozen = { ...hass({ "weather.snow": { state: "cloudy", attributes: { temperature: -2 } } }), callWS: async (m: unknown) => (calls.push(m), { "weather.snow": rows }) };
  // this device never saw the snowfall (an empty memory): without the history there is no snow …
  assert.equal(snowLevel(frozen as never, plan(), "weather.snow", t0, memory()), 0);
  assert.equal(await loadSnowHistory(frozen as never, "weather.snow", t0), true);
  // … with it the snow lies here as on the tablet that was on all night
  assert.equal(snowLevel(frozen as never, plan(), "weather.snow", t0, memory()), 1);
  // asked once an hour at most
  assert.equal(await loadSnowHistory(frozen as never, "weather.snow", t0 + 60_000), false);
  assert.equal(calls.length, 1);
  // a device that remembers snow of its own follows the history too: none in it, no snow
  const none = { ...hass({ "weather.other": { state: "cloudy", attributes: { temperature: -2 } } }), callWS: async () => ({ "weather.other": [{ s: "cloudy", lu: at(-30) }] }) };
  const mine = memory();
  mine.setItem("neonplan3d.winter_last_snow", String(t0 - 3600_000));
  assert.equal(snowLevel(none as never, plan(), "weather.other", t0, mine), 1);
  await loadSnowHistory(none as never, "weather.other", t0);
  assert.equal(snowLevel(none as never, plan(), "weather.other", t0, mine), 0);
});
