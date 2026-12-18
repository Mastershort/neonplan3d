import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONTROLS, actionOf, bindKey, keyLabel, loadControls, parseControls, reserved, saveControls, unbindKey } from "./walk-controls.ts";

test("the walk's default keys are those of a first-person game", () => {
  assert.equal(actionOf(DEFAULT_CONTROLS, "KeyW"), "forward");
  assert.equal(actionOf(DEFAULT_CONTROLS, "KeyA"), "left");
  assert.equal(actionOf(DEFAULT_CONTROLS, "ShiftLeft"), "sneak");
  assert.equal(actionOf(DEFAULT_CONTROLS, "ControlLeft"), "duck");
  assert.equal(actionOf(DEFAULT_CONTROLS, "KeyC"), "duck");
  assert.equal(actionOf(DEFAULT_CONTROLS, "Space"), "jump");
  assert.equal(actionOf(DEFAULT_CONTROLS, "PageUp"), "up");
  assert.equal(actionOf(DEFAULT_CONTROLS, "KeyX"), null);
  assert.equal(DEFAULT_CONTROLS.click, "toggle");
  assert.equal(DEFAULT_CONTROLS.rightClick, "details");
});

test("a key set on an action leaves the action it was on, and a slot can be cleared", () => {
  // C was for ducking: put on jump it ducks no more
  const c = bindKey(DEFAULT_CONTROLS, "jump", 1, "KeyC");
  assert.deepEqual(c.keys.jump, ["Space", "KeyC"]);
  assert.deepEqual(c.keys.duck, ["ControlLeft"]);
  assert.equal(actionOf(c, "KeyC"), "jump");
  // replacing a slot
  const d = bindKey(c, "forward", 0, "KeyI");
  assert.deepEqual(d.keys.forward, ["KeyI", "ArrowUp"]);
  assert.deepEqual(unbindKey(d, "forward", 1).keys.forward, ["KeyI"]);
  // the defaults stay as they were
  assert.deepEqual(DEFAULT_CONTROLS.keys.duck, ["ControlLeft", "KeyC"]);
});

test("stored controls are read with care: anything odd falls back to the defaults", () => {
  assert.deepEqual(parseControls(null), DEFAULT_CONTROLS);
  const c = parseControls({ keys: { forward: ["KeyI", 3, "<script>", "KeyO", "KeyP"] }, click: "details", rightClick: "explode", sensitivity: 99, invertY: true });
  assert.deepEqual(c.keys.forward, ["KeyI", "KeyO"]);
  assert.deepEqual(c.keys.back, DEFAULT_CONTROLS.keys.back);
  assert.equal(c.click, "details");
  assert.equal(c.rightClick, "details");
  assert.equal(c.sensitivity, 3);
  assert.equal(c.invertY, true);
  // kept and read back
  const store = new Map<string, string>();
  const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  saveControls(c, s);
  assert.deepEqual(loadControls(s), c);
  assert.deepEqual(loadControls({ getItem: () => "{broken" }), DEFAULT_CONTROLS);
});

test("keys have readable names, and Escape stays the walk's own", () => {
  assert.equal(keyLabel("KeyW"), "W");
  assert.equal(keyLabel("ShiftLeft"), "Umschalt links");
  assert.equal(keyLabel("ControlLeft", false), "Ctrl left");
  assert.equal(keyLabel("Space"), "Leertaste");
  assert.equal(keyLabel("PageDown", false), "Page down");
  assert.equal(keyLabel("ArrowUp"), "↑");
  assert.ok(reserved("Escape"));
  assert.ok(!reserved("KeyW"));
});
