import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTRA_LANGUAGES, languageCode } from "./i18n.ts";
import { deEditor } from "./i18n-editor.ts";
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
  assert.equal(languageCode("he-IL"), "he");
  assert.equal(languageCode("iw"), "he");
});

test("every further language has its file, with the keys of the Simplified Chinese one", () => {
  const zh = Object.keys(JSON.parse(readFileSync("lang/zh.json", "utf8")));
  for (const l of EXTRA_LANGUAGES) assert.ok(existsSync(`lang/${l}.json`), l);
  const hant = Object.keys(JSON.parse(readFileSync("lang/zh-hant.json", "utf8")));
  assert.deepEqual(hant.filter((k) => !zh.includes(k)), []);
});

test("Hebrew supplies every editor-specific string and the toolbar's shared labels", () => {
  const he: Record<string, string> = JSON.parse(readFileSync("lang/he.json", "utf8"));
  for (const key of [...Object.keys(deEditor), "editor", "floor_label", "tool_select", "tool_group_build", "tool_group_outside"]) {
    assert.ok(he[key]?.trim(), key);
  }
});
