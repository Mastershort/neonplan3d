import assert from "node:assert/strict";
import { test } from "node:test";
import { houseTool, isFromMirror, isToMirror, mirrorId, mirrorUrl, newMirrorId, sameView, type MirrorView } from "./mirror.ts";
import type { Building } from "./model.ts";

const view = (over: Partial<MirrorView> = {}): MirrorView => ({
  floorId: "eg",
  tool: "select",
  wallMode: "auto",
  style: "neon",
  fx: false,
  names: true,
  furnish: true,
  furniture: null,
  device: null,
  room: null,
  ...over,
});

const house = {
  version: 1,
  settings: {},
  floors: [
    {
      id: "eg",
      rooms: [{ id: "wohnen", name: "Wohnen", points: [[0, 0], [5, 0], [5, 4], [0, 4]] }],
      furniture: [{ id: "sofa", type: "sofa", x: 2, z: 1, w: 2, d: 0.9, h: 0.8, rotation: 0 }],
      placements: [{ entity_id: "light.decke", x: 2.5, z: 2 }],
      openings: [],
    },
  ],
} as unknown as Building;

test("the pairing id comes only from a clean ?mirror= value", () => {
  assert.equal(mirrorId("?mirror=ab12cd34"), "ab12cd34");
  assert.equal(mirrorId("?plan=x"), null);
  assert.equal(mirrorId("?mirror=<script>"), null);
  assert.equal(mirrorId("?mirror=ab"), null);
  const id = newMirrorId();
  assert.equal(mirrorId(`?mirror=${id}`), id);
  assert.equal(mirrorUrl("/neonplan3d", id), `/neonplan3d?mirror=${id}`);
});

test("messages from the 3D window are checked field by field", () => {
  assert.ok(isFromMirror({ type: "hello" }));
  assert.ok(isFromMirror({ type: "select", kind: "furniture", id: null }));
  assert.ok(isFromMirror({ type: "move", kind: "device", id: "light.a", x: 1, z: 2 }));
  assert.ok(isFromMirror({ type: "room", floorId: "eg", roomId: null }));
  assert.ok(!isFromMirror({ type: "move", kind: "device", id: "light.a", x: Number.NaN, z: 2 }));
  assert.ok(!isFromMirror({ type: "select", kind: "room", id: "x" }));
  assert.ok(isFromMirror({ type: "walls", mode: "cut" }));
  assert.ok(!isFromMirror({ type: "walls", mode: "glass" }));
  assert.ok(!isFromMirror({ type: "delete" }));
  assert.ok(!isFromMirror(null));
});

test("messages from the editor carry a complete view and, when it changed, the plan", () => {
  assert.ok(isToMirror({ type: "state", view: view() }));
  assert.ok(isToMirror({ type: "state", view: view(), building: house }));
  assert.ok(isToMirror({ type: "bye" }));
  assert.ok(!isToMirror({ type: "state", view: { ...view(), wallMode: "x" } }));
  assert.ok(!isToMirror({ type: "state", view: view(), building: { floors: "no" } }));
});

test("the same view is not sent twice", () => {
  assert.ok(sameView(view(), view()));
  assert.ok(!sameView(view(), view({ furniture: "sofa" })));
  assert.ok(!sameView(null, view()));
});

test("roof and energy show the whole house", () => {
  assert.ok(houseTool("roof"));
  assert.ok(houseTool("energy"));
  assert.ok(!houseTool("furniture"));
});
