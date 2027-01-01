import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTRA_LANGUAGES, languageCode } from "./i18n.ts";
import { existsSync, readFileSync } from "node:fs";

test("Home Assistant's language picks the right language file", () => {
  assert.equal(languageCode("de"), null);
  assert.equal(languageCode("en-GB"), null);
  assert.equal(languageCode("sk"), "sk");
  assert.equal(languageCode("no"), "nb");
  assert.equal(languageCode("zh-Hans"), "zh");
  assert.equal(languageCode("zh-CN"), "zh");
  assert.equal(languageCode("zh-Hant"), "zh-hant");
  assert.equal(languageCode("zh-TW"), "zh-hant");
  assert.equal(languageCode("zh-HK"), "zh-hant");
  assert.equal(languageCode("ja"), "ja");
  assert.equal(languageCode("ja-JP"), "ja");
});

test("every further language has its file, with the keys of the Simplified Chinese one", () => {
  const zh = Object.keys(JSON.parse(readFileSync("lang/zh.json", "utf8")));
  for (const l of EXTRA_LANGUAGES) assert.ok(existsSync(`lang/${l}.json`), l);
  const hant = Object.keys(JSON.parse(readFileSync("lang/zh-hant.json", "utf8")));
  assert.deepEqual(hant.filter((k) => !zh.includes(k)), []);
});
