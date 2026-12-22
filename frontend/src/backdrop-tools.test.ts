import assert from "node:assert/strict";
import { test } from "node:test";
import { orderQuad, quadSize, squareToQuad, stretchFrom, warpQuad } from "./backdrop-tools.ts";
import type { Vec2 } from "./model.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("two measured stretches tell a picture's scale along its width and its height", () => {
  // a picture squeezed to 90 % in height: a 4 m wall across measures 4, a 5 m wall down measures 4.5
  const s = stretchFrom({ d: [4, 0], real: 4 }, { d: [0, 4.5], real: 5 })!;
  near(s.a, 1);
  near(s.b, 5 / 4.5);
  near(s.off, 5 / 4.5 - 1);
  // slanted stretches work as well: the same picture, two diagonals
  const t = stretchFrom({ d: [3, 0.9], real: Math.hypot(3, 1) }, { d: [1, 3.6], real: Math.hypot(1, 4) })!;
  near(t.a, 1);
  near(t.b, 1 / 0.9);
  // a picture that is not stretched: both ways the same
  const even = stretchFrom({ d: [2, 0], real: 4 }, { d: [0, 3], real: 6 })!;
  near(even.a, 2);
  near(even.off, 0);
});

test("two stretches running the same way cannot tell a stretch; contradicting ones neither", () => {
  assert.equal(stretchFrom({ d: [4, 0], real: 4 }, { d: [3, 0.2], real: 3 }), null);
  assert.equal(stretchFrom({ d: [4, 0], real: 4 }, { d: [4, 4], real: 3 }), null);
});

test("four tapped corners are put in order from the top left, clockwise on the screen", () => {
  const q: Vec2[] = [[10, 90], [95, 12], [8, 10], [90, 88]];
  assert.deepEqual(orderQuad(q), [[8, 10], [95, 12], [90, 88], [10, 90]]);
  const [w, h] = quadSize(orderQuad(q));
  assert.ok(w > 80 && w < 90 && h > 75 && h < 82);
});

test("the square is mapped onto the four corners, and a sheet seen at an angle is pulled straight", () => {
  const quad: Vec2[] = [[2, 1], [7, 2], [8, 7], [1, 6]];
  const at = squareToQuad(quad);
  for (const [i, [s, t]] of ([[0, 0], [1, 0], [1, 1], [0, 1]] as Vec2[]).entries()) {
    const p = at(s, t);
    near(p[0], quad[i][0]);
    near(p[1], quad[i][1]);
  }
  // a 10 × 10 picture: black inside the quad's left half (in its own frame), white elsewhere
  const size = 10;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  const src = { data, width: size, height: size };
  // paint by walking the quad's own frame finely
  for (let s = 0; s < 0.5; s += 0.004) {
    for (let t = 0; t <= 1; t += 0.004) {
      const [x, y] = at(s, t);
      const o = (Math.min(size - 1, Math.floor(y)) * size + Math.min(size - 1, Math.floor(x))) * 4;
      data[o] = data[o + 1] = data[o + 2] = 0;
    }
  }
  const out = warpQuad(src, quad, 8, 8);
  const red = (x: number, y: number) => out[(y * 8 + x) * 4];
  // straightened: the left columns dark, the right ones light, whatever the row
  for (const y of [1, 4, 6]) {
    assert.ok(red(1, y) < 90, `left at row ${y}: ${red(1, y)}`);
    assert.ok(red(6, y) > 165, `right at row ${y}: ${red(6, y)}`);
  }
  assert.equal(out[3], 255);
});
