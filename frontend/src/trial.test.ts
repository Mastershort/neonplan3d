import { test } from "node:test";
import assert from "node:assert/strict";
import { trialDaysLeft, trialNote, trialOffered, type Trial } from "./trial.ts";

const DAY = 86_400_000;
const until = "2026-12-11T21:00:00Z";
const end = Date.parse(until);
const running: Trial = { available: false, active: true, until, used: true, days: 7, had: until };

test("days left are rounded up and never below zero", () => {
  assert.equal(trialDaysLeft(until, end - 7 * DAY), 7);
  assert.equal(trialDaysLeft(until, end - 6.5 * DAY), 7);
  assert.equal(trialDaysLeft(until, end - 60_000), 1);
  assert.equal(trialDaysLeft(until, end), 0);
  assert.equal(trialDaysLeft(until, end + DAY), 0);
  assert.equal(trialDaysLeft(null, end), 0);
  assert.equal(trialDaysLeft("soon", end), 0);
});

test("the trial is offered only while the shop lets it start", () => {
  assert.equal(trialOffered({ available: true, active: false, until: null, used: false, days: 7 }), true);
  assert.equal(trialOffered(running), false);
  assert.equal(trialOffered({ ...running, active: false }), false);
  assert.equal(trialOffered(null), false);
  assert.equal(trialOffered(undefined), false);
});

test("the note before the end comes in the last two days, once per trial", () => {
  assert.equal(trialNote(running, end - 3 * DAY, []), null);
  assert.deepEqual(trialNote(running, end - 2 * DAY, []), { kind: "ending", key: `ending@${until}` });
  assert.deepEqual(trialNote(running, end - DAY, []), { kind: "ending", key: `ending@${until}` });
  assert.equal(trialNote(running, end - DAY, [`ending@${until}`]), null);
  // the end passed, but the shop was not asked again yet: no note
  assert.equal(trialNote(running, end + 1, []), null);
});

test("the note after the end needs a trial this installation had, once", () => {
  const over: Trial = { available: false, active: false, until: null, used: true, days: 7, had: until };
  assert.deepEqual(trialNote(over, end + DAY, []), { kind: "ended", key: `ended@${until}` });
  assert.equal(trialNote(over, end + DAY, [`ending@${until}`, `ended@${until}`]), null);
  // used elsewhere (another installation, another key): nothing to say here
  assert.equal(trialNote({ ...over, had: null }, end + DAY, []), null);
  assert.equal(trialNote({ available: true, active: false, until: null, used: false, days: 7 }, end, []), null);
  assert.equal(trialNote(null, end, []), null);
});
