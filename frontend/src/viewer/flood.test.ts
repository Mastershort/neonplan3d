import assert from "node:assert/strict";
import { test } from "node:test";
import { GeoBuffer } from "./geo.ts";
import { pushLampModel } from "./viewer3d.ts";
import { FLOOD_LAMP_Y, FURNITURE_SIZE, LAMP_MODEL } from "../model.ts";

test("a floodlight is a lamp of its own with its own model and size", () => {
  assert.equal(LAMP_MODEL.lamp_flood, "flood");
  assert.deepEqual(FURNITURE_SIZE.lamp_flood, [0.22, 0.14, 0.18]);
});

test("a floodlight hangs on the wall behind it and its housing looks down, away from the wall", () => {
  const buf = new GeoBuffer();
  // rotation 0: the wall is behind it at -z, the front faces +z
  const [w, d, h] = [0.22, 0.14, 0.18];
  pushLampModel(buf, { lamp: "flood", x: 0, z: 0, size: [w, d, h], base: 2.6, rotation: 0, variant: null, roll: 0, upright: false, rise: 0 }, 3, 0xffffff);
  const p = buf.p;
  const col = buf.c;
  let minZ = Infinity;
  // the glass is the only part in the light's colour (white here); the housing is dark
  const glass: [number, number][] = [];
  for (let i = 0; i < p.length; i += 3) {
    minZ = Math.min(minZ, p[i + 2]);
    if (col[i] > 0.99 && col[i + 1] > 0.99 && col[i + 2] > 0.99) glass.push([p[i + 1], p[i + 2]]);
  }
  // nothing reaches into the wall
  assert.ok(minZ >= -d / 2 - 1e-6, `into the wall: ${minZ}`);
  // the glass looks down and away from the wall: its top edge stands further out than its bottom edge
  assert.ok(glass.length >= 4);
  const ys = glass.map((g) => g[0]);
  const top = glass.filter((g) => g[0] > Math.max(...ys) - 0.01);
  const bottom = glass.filter((g) => g[0] < Math.min(...ys) + 0.01);
  const zOf = (gs: [number, number][]) => gs.reduce((a, g) => a + g[1], 0) / gs.length;
  assert.ok(zOf(top) > zOf(bottom) + 0.05, `top edge ${zOf(top)} bottom edge ${zOf(bottom)}`);
  // without its own height it hangs high on the wall
  const plain = new GeoBuffer();
  pushLampModel(plain, { lamp: "flood", x: 0, z: 0, size: [w, d, h], base: undefined, rotation: 0, variant: null, roll: 0, upright: false, rise: 0 }, 3, 0xffffff);
  const heights = plain.p.filter((_, i) => i % 3 === 1);
  assert.ok(Math.min(...heights) > FLOOD_LAMP_Y - 0.1, `low ${Math.min(...heights)}`);
});
