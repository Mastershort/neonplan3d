import { test } from "node:test";
import assert from "node:assert/strict";
import { STAR_AFTER_DAYS, starAskDue } from "./star-ask.ts";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 3);

test("the first visit is remembered, nothing is shown", () => {
  assert.deepEqual(starAskDue(null, now, 5), { show: false, store: String(now) });
});

test("asked only after two weeks and only with a drawn plan", () => {
  const first = String(now - (STAR_AFTER_DAYS - 1) * DAY);
  assert.deepEqual(starAskDue(first, now, 5), { show: false });
  const old = String(now - STAR_AFTER_DAYS * DAY);
  assert.deepEqual(starAskDue(old, now, 5), { show: true });
  assert.deepEqual(starAskDue(old, now, 0), { show: false });
});

test("closed for good stays closed", () => {
  assert.deepEqual(starAskDue("0", now, 5), { show: false });
});

test("a broken or future value starts the count again", () => {
  assert.deepEqual(starAskDue("abc", now, 5), { show: false, store: String(now) });
  assert.deepEqual(starAskDue(String(now + DAY), now, 5), { show: false, store: String(now) });
});
