import assert from "node:assert/strict";
import { test } from "node:test";
import { builtInScreensLive, guardedScreensLive, rulesInOrder, type PictureRule, type ScreensLive } from "./screens-live.ts";
import type { HassEntity, HomeAssistant } from "./types.ts";

const tv: HassEntity = { entity_id: "media_player.tv", state: "playing", attributes: { app_name: "Netflix", entity_picture: "/api/media_player_proxy/tv" } } as unknown as HassEntity;
const hass = { states: { "sensor.door": { entity_id: "sensor.door", state: "open", attributes: {} } } } as unknown as HomeAssistant;
const rules: PictureRule[] = [
  { entity: "sensor.door", state: "closed", image: "a" },
  { entity: "sensor.door", state: "open", image: "b" },
];

test("the core's own screens: the app's colour, the cover and the first matching rule", () => {
  assert.deepEqual(builtInScreensLive.mediaScreen(tv), { color: [0.9, 0.04, 0.08], picture: "/api/media_player_proxy/tv" });
  assert.equal(builtInScreensLive.pictureRule(hass, rules), rules[1]);
  assert.equal(builtInScreensLive.pictureRule(hass, [rules[0]]), null);
});

test("without a module the core's own answer", () => {
  assert.equal(guardedScreensLive(null), builtInScreensLive);
});

test("a module's answer is used", () => {
  const mod: ScreensLive = { mediaScreen: () => ({ color: [0, 1, 0], picture: null }), pictureRule: (_h, r) => r[0] };
  const live = guardedScreensLive(mod);
  assert.deepEqual(live.mediaScreen(tv), { color: [0, 1, 0], picture: null });
  assert.equal(live.pictureRule(hass, rules), rules[0]);
});

test("a module that throws or answers out of shape leaves it to the core's own, and is reported", () => {
  const warned: unknown[] = [];
  const throwing: ScreensLive = {
    mediaScreen() {
      throw new Error("broken");
    },
    pictureRule() {
      throw new Error("broken");
    },
  };
  let live = guardedScreensLive(throwing, (e) => warned.push(e));
  assert.deepEqual(live.mediaScreen(tv), builtInScreensLive.mediaScreen(tv));
  assert.equal(live.pictureRule(hass, rules), rules[1]);
  assert.equal(warned.length, 2);
  const odd = { mediaScreen: () => ({ color: "red", picture: 3 }), pictureRule: () => ({ entity: "x", state: "y", image: "z" }) } as unknown as ScreensLive;
  live = guardedScreensLive(odd, (e) => warned.push(e));
  assert.deepEqual(live.mediaScreen(tv), builtInScreensLive.mediaScreen(tv));
  assert.equal(live.pictureRule(hass, rules), rules[1]);
  assert.equal(warned.length, 4);
});

test("rules are read in the order the editor shows them: grouped by entity, the groups by their first rule (#1507)", () => {
  const a1 = { entity: "sensor.now", state: "Switch", image: "1" };
  const b1 = { entity: "sensor.channel", state: "KiKA", image: "2" };
  const a2 = { entity: "sensor.now", state: "Disney", image: "3" };
  const a3 = { entity: "sensor.now", attribute: "app", state: "x", image: "4" };
  assert.deepEqual(rulesInOrder([a1, b1, a2, a3]), [a1, a2, b1, a3]);
  const grouped = [a1, a2, b1];
  assert.equal(rulesInOrder(grouped), grouped);
  // a value added to the first entity later wins over the second entity's rule
  const states = { states: { "sensor.now": { state: "Disney", attributes: {} }, "sensor.channel": { state: "KiKA", attributes: {} } } } as never;
  assert.equal(builtInScreensLive.pictureRule(states, rulesInOrder([a1, b1, a2])), a2);
});
