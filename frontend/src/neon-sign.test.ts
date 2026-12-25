import assert from "node:assert/strict";
import { test } from "node:test";
import { signLines, signText, signValue } from "./neon-sign.ts";

test("a neon sign shows its entity's value behind the text, or where the text says {}", () => {
  assert.equal(signText("Diesel", "1,759 €"), "Diesel 1,759 €");
  assert.equal(signText("Diesel {} | Super", "1,759 €"), "Diesel 1,759 € | Super");
  assert.equal(signText(null, "21,5 °C"), "21,5 °C");
  // no value (the sensor is away): the text alone, the placeholder goes
  assert.equal(signText("Diesel {}", null), "Diesel");
  assert.deepEqual(signLines(signText("", null)), ["Neon"]);
  assert.deepEqual(signLines(signText("Aussen | {}", "3,2 °C")), ["Aussen", "3,2 °C"]);
});

test("the value keeps the decimals Home Assistant shows, in the user's number format, with its unit", () => {
  assert.equal(signValue("1.759", "€", null, "de"), "1,759 €");
  assert.equal(signValue("1.759", "€", 2, "de"), "1,76 €");
  assert.equal(signValue("21", "°C", null, "en"), "21 °C");
  assert.equal(signValue("3.14159", null, null, "en"), "3.142");
  assert.equal(signValue("Restmüll", null, null, "de"), "Restmüll");
  assert.equal(signValue("unavailable", "€", null, "de"), null);
  assert.equal(signValue(undefined, "€", null, "de"), null);
});
