import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceAction, switchesSomething, type DeviceActions } from "./device-actions.ts";

const actions = {
  "media_player.tv": { tap: { action: "navigate", target: " /lovelace/tv " }, hold: { action: "more_info" } },
  "light.hall": { tap: { action: "none" } },
  "switch.pump": { tap: { action: "service", target: "script.turn_on", data: { entity_id: "script.pump_once" } } },
  "cover.blind": { hold: { action: "more_info", target: "cover.all_blinds" } },
  "media_player.a": { tap: { action: "navigate" } },
  "media_player.b": { tap: { action: "service", target: "toggle" } },
  "media_player.c": { tap: { action: "toggle" } },
  "media_player.d": { tap: "navigate" },
} as unknown as Record<string, DeviceActions>;

test("an own action per device from the card's YAML replaces its tap or long press (#1227)", () => {
  assert.deepEqual(deviceAction(actions, "media_player.tv", "tap"), { action: "navigate", target: "/lovelace/tv" });
  assert.deepEqual(deviceAction(actions, "media_player.tv", "hold"), { action: "more_info", target: "media_player.tv" }, "more_info opens the device itself");
  assert.deepEqual(deviceAction(actions, "cover.blind", "hold"), { action: "more_info", target: "cover.all_blinds" });
  assert.deepEqual(deviceAction(actions, "light.hall", "tap"), { action: "none" });
  assert.deepEqual(deviceAction(actions, "switch.pump", "tap"), { action: "service", target: "script.turn_on", data: { entity_id: "script.pump_once" } });
  assert.equal(switchesSomething(deviceAction(actions, "switch.pump", "tap")!), true);
  assert.equal(switchesSomething(deviceAction(actions, "media_player.tv", "tap")!), false);
});

test("without the option, for another gesture or device, or with an action that cannot run: the default stays", () => {
  assert.equal(deviceAction(null, "light.hall", "tap"), null);
  assert.equal(deviceAction(undefined, "light.hall", "tap"), null);
  assert.equal(deviceAction(actions, "light.hall", "hold"), null);
  assert.equal(deviceAction(actions, "light.kitchen", "tap"), null);
  for (const id of ["media_player.a", "media_player.b", "media_player.c", "media_player.d"]) assert.equal(deviceAction(actions, id, "tap"), null, id);
});
