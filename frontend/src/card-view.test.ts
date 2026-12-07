import assert from "node:assert/strict";
import { test } from "node:test";
import { CARRY_VIEW_MS, carriedView, type CardView } from "./card-view.ts";

test("a card put up by a dashboard rebuild carries on with the floor and room of the card it replaces (#1386)", () => {
  const views = new Map<string, CardView>();
  views.set("yaml-a", { floor: "eg", room: "kitchen", at: 1000 });
  assert.deepEqual(carriedView(views, "yaml-a", 1200), { floor: "eg", room: "kitchen", at: 1000 });
  // taken once: a further card starts from its start view
  assert.equal(carriedView(views, "yaml-a", 1300), null);
});

test("only the same YAML and only within moments carries a view over", () => {
  const views = new Map<string, CardView>();
  views.set("yaml-a", { floor: "eg", room: null, at: 1000 });
  assert.equal(carriedView(views, "yaml-b", 1100), null, "another card");
  assert.equal(carriedView(views, "yaml-a", 1000 + CARRY_VIEW_MS + 1), null, "too late: the start view as before");
  assert.equal(views.size, 0, "an old view is dropped");
});
