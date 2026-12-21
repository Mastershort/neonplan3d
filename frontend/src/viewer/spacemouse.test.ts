import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReport, type SpaceAxes } from "./spacemouse.ts";

const zero = (): SpaceAxes => ({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 });

function report(...values: number[]): DataView {
  const v = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((n, i) => v.setInt16(i * 2, n, true));
  return v;
}

test("a newer SpaceMouse sends all six axes in report 1", () => {
  const a = zero();
  assert.equal(parseReport(1, report(350, -350, -350, 0, 0, 350), a), true);
  assert.equal(a.tx, 1);
  assert.equal(a.ty, 1, "y towards you is negative: pushed away is forward");
  assert.equal(a.tz, 1, "z down is negative: pulled up");
  assert.equal(a.rz, 1);
  assert.equal(a.rx, 0);
});

test("an older SpaceNavigator sends rotation in report 2", () => {
  const a = zero();
  parseReport(1, report(0, 0, 0), a);
  parseReport(2, report(-350, 0, 0), a);
  assert.equal(a.rx, -1);
  assert.equal(a.tx, 0);
});

test("small deflections stay in the dead zone, larger ones grow softly", () => {
  const a = zero();
  parseReport(1, report(10, 0, 0, 0, 0, 175), a);
  assert.equal(a.tx, 0);
  assert.ok(a.rz > 0 && a.rz < 0.5, `half deflection gives less than half speed (${a.rz})`);
});

test("button reports are not taken as axes", () => {
  assert.equal(parseReport(3, report(1), zero()), false);
});
