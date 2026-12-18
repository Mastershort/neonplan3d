// Builds the two bundles into custom_components/neonplan3d/frontend and checks the size budgets.

import { build, context } from "esbuild";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

const out = "../custom_components/neonplan3d/frontend";
const watch = process.argv.includes("--watch");

const common = {
  bundle: true,
  format: "esm",
  // older iPads stay on iOS 15/16: Safari 15 is the oldest with WebGL 2 (three.js needs it); newer syntax such as
  // static class blocks (Safari 16.4) is turned into older code, otherwise the 3D view fails to load there
  target: ["safari15", "chrome94", "firefox93", "edge94"],
  minify: !watch,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
};

// the 3D view (three.js) with parts not every home uses split off: they load the first time they are needed and share
// three.js with it (code splitting). Their chunks are named neonplan3d-3d-<hash>.js; the old ones are removed first.
const VIEWER_OUT = `${out}/neonplan3d-3d.js`;
const viewerConfig = { ...common, entryPoints: { "neonplan3d-3d": "src/viewer/viewer3d.ts" }, outdir: out, splitting: true, chunkNames: "neonplan3d-3d-[hash]", metafile: true };
function clearViewerChunks() {
  for (const f of readdirSync(out)) if (/^neonplan3d-3d-[\w-]+\.js$/.test(f)) unlinkSync(`${out}/${f}`);
}
// the card's visual editor only loads in the dashboard's card dialog
// the language files (lang/*.json) are fetched with a hash of their content, so a new text is never stale
const LANGS = ["fr", "es", "nl", "it", "hu", "da", "sv", "nb", "nn", "fi", "cs", "pl", "ro", "sl", "sk", "zh", "zh-hant", "pt", "tr", "he"];
const langHash = createHash("sha256")
  // line endings normalised: a file written with CRLF on Windows must give the same hash as the LF copy CI checks out
  .update(LANGS.map((l) => (existsSync(`lang/${l}.json`) ? readFileSync(`lang/${l}.json`, "utf8").replace(/\r\n/g, "\n") : "")).join("\n"))
  .digest("hex")
  .slice(0, 12);
// the editor and the card's visual editor take the texts from the main bundle, which is always loaded before them
// (main.ts puts its module on globalThis.__fp3dI18n): src/i18n.ts is not bundled into them a second time
const I18N = resolvePath("src/i18n.ts");
const I18N_EXPORTS = ["languageCode", "languageReady", "loadLanguage", "addTexts", "translate", "formatNumber"];
const sharedI18n = {
  name: "shared-i18n",
  setup(b) {
    b.onResolve({ filter: /(^|[\\/])i18n\.ts$/ }, (args) => (resolvePath(args.resolveDir, args.path) === I18N ? { path: "i18n", namespace: "fp3d-shared" } : undefined));
    b.onLoad({ filter: /.*/, namespace: "fp3d-shared" }, () => ({
      loader: "js",
      contents: [
        "const m = () => globalThis.__fp3dI18n || (() => { throw new Error('NeonPlan 3D: the editor needs the main bundle loaded first'); })();",
        "export const EXTRA_LANGUAGES = m().EXTRA_LANGUAGES;",
        ...I18N_EXPORTS.map((n) => `export const ${n} = (...a) => m().${n}(...a);`),
      ].join("\n"),
    }));
  },
};
const cardEditorConfig = { ...common, entryPoints: ["src/card-editor.ts"], outfile: `${out}/neonplan3d-card-editor.js`, define: { __FP3D_LANG_HASH__: JSON.stringify(langHash) }, plugins: [sharedI18n] };
const version = JSON.parse(readFileSync("../custom_components/neonplan3d/manifest.json", "utf8")).version;
// the editor is only needed by admins who open it, so it is a bundle of its own as well
// (it draws furniture previews with the 3D bundle, so it knows that bundle's hash too; card templates use the card editor)
const editorConfig = (viewerHash, locateHash, cardEditorHash, osmHash) => ({
  ...common,
  entryPoints: ["src/components/editor.ts"],
  outfile: `${out}/neonplan3d-editor.js`,
  plugins: [sharedI18n],
  define: {
    __FP3D_VIEWER_HASH__: JSON.stringify(viewerHash),
    __FP3D_LANG_HASH__: JSON.stringify(langHash),
    __FP3D_LOCATE_HASH__: JSON.stringify(locateHash),
    __FP3D_CARD_EDITOR_HASH__: JSON.stringify(cardEditorHash),
    __FP3D_OSM_HASH__: JSON.stringify(osmHash),
    // the overview of the open screens compares their versions with this one
    __FP3D_VERSION__: JSON.stringify(version),
  },
});
// the time travel (Pro) only loads when it starts; its texts come from the main bundle
const timeTravelConfig = { ...common, entryPoints: ["src/timetravel/entry.ts"], outfile: `${out}/neonplan3d-timetravel.js` };
// the fun packs (pets …) only load when one is unlocked and switched on; three.js is lent by the 3D bundle
const funConfig = { ...common, entryPoints: ["src/fun/entry.ts"], outfile: `${out}/neonplan3d-fun.js` };
// voice (the microphone probe for now) only loads when it is asked for
const voiceConfig = { ...common, entryPoints: ["src/voice/entry.ts"], outfile: `${out}/neonplan3d-voice.js` };
// the locating setup assistant only loads when an admin opens it
const locateConfig = { ...common, entryPoints: ["src/locate/entry.ts"], outfile: `${out}/neonplan3d-locate.js` };
// fetching the neighbourhood from OpenStreetMap only loads when an admin fetches the map
const osmConfig = { ...common, entryPoints: ["src/surround-fetch.ts"], outfile: `${out}/neonplan3d-osm.js` };
// the import page of the website (other programs' plans to NeonPlan, in the browser): not part of the integration
const importConfig = { ...common, entryPoints: ["src/import/app.ts"], outfile: "../site/import/neonplan-import.js" };
// The main bundle loads the 3D bundle with a hash of its content in the URL, so a new 3D bundle is
// never taken from the browser cache (the integration version only changes after a restart).
// the frontend knows its own version, to notice a backend that still runs an older one
const mainConfig = (viewerHash, editorHash, cardEditorHash, timeTravelHash, funHash, voiceHash, locateHash) => ({
  ...common,
  entryPoints: ["src/main.ts"],
  outfile: `${out}/neonplan3d.js`,
  define: {
    __FP3D_VIEWER_HASH__: JSON.stringify(viewerHash),
    __FP3D_EDITOR_HASH__: JSON.stringify(editorHash),
    __FP3D_CARD_EDITOR_HASH__: JSON.stringify(cardEditorHash),
    __FP3D_TIMETRAVEL_HASH__: JSON.stringify(timeTravelHash),
    __FP3D_FUN_HASH__: JSON.stringify(funHash),
    __FP3D_VOICE_HASH__: JSON.stringify(voiceHash),
    __FP3D_LOCATE_HASH__: JSON.stringify(locateHash),
    __FP3D_VERSION__: JSON.stringify(version),
    __FP3D_LANG_HASH__: JSON.stringify(langHash),
  },
});
const hashOf = (file) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);

// Self-hosted fonts (SIL OFL): latin subset of the variable weight axis, shipped with their licences.
const FONTS = [
  ["figtree", "figtree-latin-wght-normal.woff2", "figtree.woff2"],
  ["bricolage-grotesque", "bricolage-grotesque-latin-wght-normal.woff2", "bricolage-grotesque.woff2"],
];
function copyFonts() {
  mkdirSync(`${out}/fonts`, { recursive: true });
  // pictures shown in the app (a preview of a coming Pro add-on)
  mkdirSync(`${out}/images`, { recursive: true });
  copyFileSync("assets/solar-pro.jpg", `${out}/images/solar-pro.jpg`);
  // further languages, fetched by the bundles only when Home Assistant runs in them
  mkdirSync(`${out}/lang`, { recursive: true });
  for (const l of LANGS) if (existsSync(`lang/${l}.json`)) copyFileSync(`lang/${l}.json`, `${out}/lang/${l}.json`);
  for (const [pkg, file, name] of FONTS) {
    const dir = `node_modules/@fontsource-variable/${pkg}`;
    copyFileSync(`${dir}/files/${file}`, `${out}/fonts/${name}`);
    copyFileSync(`${dir}/LICENSE`, `${out}/fonts/${pkg}-LICENSE.txt`);
  }
}

// main 810 KB, editor 1040 KB and card editor 318 KB on 2026-11-04 for several floor plans (3.0), the overview of all plans with
// their warnings, and cards for some rooms (the map to tap them on): the plan picker, the controller
// switching plans, the editor's ⚙ → Floor plans (new, copy, from a file, names, icons, order, the bin) and their texts
// editor 1012 KB on 2026-11-03 for the overview of the open screens and its texts
// card editor 306 KB on 2026-11-03 for the template's values in its form and the link to NeonPlan's editor
// main 780 KB and editor 1004 KB on 2026-11-03 for room actions (vacuum this room, everything off) and "here"/"there" by voice
// main 772 KB, editor 996 KB and card editor 300 KB on 2026-11-03 for card templates (made in the editor, picked on a tablet) and their texts
// main 674 KB and 3D 812 KB on 2026-10-22 for richer module cards (a state line, a second value, a chain, cells, a hint), module markers and solid module pipes
// main 668 KB and 3D 808 KB on 2026-10-22 for what modules may draw: lines in the flow layer, surfaces over floors and lawns, labels, layered light on an item, a card curve, fields on furniture and module settings
// 3D 796 KB and editor 916 KB on 2026-10-21 for roof sections that cut each other, wings meeting a roof in valleys (#466, #605) and the ends per section
// editor 860 KB on 2026-10-19 for sloping walls, the background section and the 1.21 texts
// main 632 KB and 3D 792 KB on 2026-10-19 for wall switches and sockets (gangs with their own entities, #593) and their texts
// card editor 256 KB on 2026-10-19 for the 1.21 texts (3D lock, full screen, ceiling fan)
// main 640 KB on 2026-10-19 for the access point and the water heater (D582) and their texts
// main 648 KB on 2026-10-19 for the settings menu and the module loader texts
// editor 872 KB on 2026-10-19 for the settings menu, the side bar grip and the extra value
// main 620 KB and card editor 250 KB on 2026-10-17 for the live director (Kamera-Cockpit) and its texts; the microphone probe has its own bundle
// raised 2026-10-06 for the 1.12 round (outdoor round, hip-end solar, marker names): still small enough for old wall tablets;
// main raised to 440 KB on 2026-10-08 for the time travel's switch, texts and read-only guards (its own code loads lazily), to 450 KB the same day for room to fix things;; card editor 180 KB the same day (it carries the German and English texts)
// the time travel bundle raised to 120 KB on 2026-10-08 for phases 2/3 (the week, live edge, events sheet, summaries – loaded only when travelling)
// main 480 KB, editor 570 KB, card editor 185 KB on 2026-10-09 for Pool Pro (pool state, glass card, alerts and its texts in German and English);
// main 495 KB, editor 600 KB, card editor 190 KB the same day for the pool tool, its pipes, devices and texts
// editor 620 KB on 2026-10-10 for the wall view (furniture on a wall from the front; later pipes and cables on walls)
// editor 640 KB on 2026-10-10: the wall view grew (3D in the room, lift, turn, lock, tap into a room); the next wall update (doors, windows, runs) needs room too
// main 510 KB, 3D 760 KB, editor 680 KB, card editor 196 KB on 2026-10-10 for pipes on walls (Pool Pro: runs with a height per point,
// T-pieces, ball valves, real tubes in 3D) and their texts – the doors and windows of the wall view come next
// editor 730 KB, card editor 205 KB on 2026-10-10 for the parts' cards (connections, drawings, joining) and their texts
// editor 760 KB, card editor 210 KB on 2026-10-12 for furniture blocks, the wall view side bar and "Technik zeichnen"
// main 530 KB on 2026-10-11 for the walk through the house (its controls and texts; the walking itself lives in the 3D bundle)
// editor 770 KB on 2026-10-12 for the fun packs on the extensions page (the pets: kinds, breeds, furs, floors)
// card editor 215 KB on 2026-10-12 (it carries the German and English texts, now with the pets)
// main 540 KB on 2026-10-12 for the fun packs' switch (pets: the loader, settings and texts; the animals live in their own bundle)
// main 550 KB and editor 780 KB on 2026-10-13 for the customer wishes (air conditioner, cooktop states, one-colour lamps, watt threshold) and roof windows in the room card
// card editor 220 KB on 2026-10-13 for the cellar and ground texts (the card editor shares the language table)
// card editor 225 KB on 2026-10-13 for the floor menu texts
// main 560 KB on 2026-10-13 for the Halloween gift notice, the extension badge and the cellar texts
// editor 790 KB on 2026-10-13 for the tidied toolbar (tool and view menus)
// editor 800 KB on 2026-10-14 for the awning (form, sensors) and the 1.18.2 fixes
// main 570 KB, 3D 770 KB and card editor 230 KB on 2026-10-14 for the awnings (five kinds) and their texts
// main 590 KB, editor 820 KB, card editor 235 KB on 2026-10-15 for the household (bins, mailboxes, Haushalt Pro) and its texts
// editor 930 KB on 2026-10-23 for the locating section and the people setting in ⚙ House
// main 692 KB on 2026-10-24 (was 688): the panel microphone asks locating first and flies into the rooms of the answer; presence zones place people at furniture and doors
// locate 160 KB on 2026-10-24 (was 140): the locating setup carries its texts in 18 languages, the key helper, the Android transmitter hints and the fly switch (it only loads when an admin opens it)
// main 694 KB on 2026-10-25 (was 692): people without a tracker in Home Assistant still show where they are located (#744)
// main 696 KB on 2026-10-26 (was 694): roof windows find their room, the card checks the current floor (2.0.5)
// main 698 KB, editor 932 KB on 2026-10-26: turning roof parts (#634, #724) and its texts
// editor 934 KB, card editor 269 KB on 2026-10-26: the door's own opening angle and its texts
// main 700 KB, card editor 270 KB on 2026-10-26: the warning for unavailable contacts and its texts
// card editor 268 KB on 2026-10-25 (was 267): the texts of the invitation to the usage reports
// main 702 KB, 3D 836 KB, editor 936 KB, card editor 271 KB on 2026-10-27: sun arc, house shadow and windows glowing out at night
// 3D 816 KB on 2026-10-25 (was 812): free walls drawn as outer walls find their outside (blinds, glass), pets walk on at their own pace on tablets, door glass on both faces
// editor 941 KB on 2026-10-28: a camera's look as furniture follows the camera (#779)
// main 718 KB, editor 940 KB, card editor 272 KB on 2026-10-28: the ⚙ settings over the 3D view, modules' sheets in rooms and the ⭐ menu (announcements), detection sensors chosen per camera, and their texts
// main 722 KB, editor 944 KB, card editor 273 KB on 2026-10-28: a module's list edited entry by entry, module markers standing in rooms, the backup import's reason
// editor 946 KB on 2026-10-29: the power outage picker offers fitting sources only (#831)
// main 724 KB on 2026-10-29 for the 3D safety net on graphics chips that fail on the sun effects (#827), the 24-hour clock from the profile (#823) and their texts
// main 726 KB on 2026-10-29: announcements from automations shown and spoken on the screens
// main 730 KB, editor 951 KB on 2026-10-31: Slovak as a language, the glass cards' size in the ⚙ menu for everyone
// main 729 KB, card editor 279 KB on 2026-10-31: the card editor offers start room, 3D lock, keep view, walk, controls side and the time travel range and speed, with their texts
// 3D 837 KB on 2026-10-31: the light of every lamp kept while a colour effect only recolours it (#885)
// main 734 KB, 3D 841 KB, editor 958 KB, card editor 281 KB on 2026-11-01: gates in fences (#818), the plain floor plan without furniture, right click back – with their texts
// editor 950 KB on 2026-10-31: templates leave out every entity, wherever it stands (#855), and the room-tap setting in the editor (#883)
// main 728 KB, editor 949 KB, card editor 276 KB on 2026-10-31: the room of this device and of the card (`voice_area`) for sentences without a room ("Licht an") and their texts
// main 739 KB, editor 968 KB, card editor 284 KB on 2026-11-01: NeonPlan Print for supporters (card on Extensions, "new" dot, "Print in 3D" in the editor) with its texts
// main 738 KB, 3D 842 KB, editor 964 KB, card editor 283 KB on 2026-11-01 (2.2.0): sloping free walls (#834), terrace roofs at thick walls and an overhang per side (#863), the sun arc around the whole plot (#833), the cable hub and the inverter cable to the grid point (#841), light-well depth (#890), soft sun patches (#819) – with their texts
// editor 982 KB on 2026-11-03: the fun packs in ⚙ Settings (moved from the extensions page)
// main 764 KB, 3D 850 KB, editor 978 KB, card editor 290 KB on 2026-11-03: winter – fairy lights along the eaves, snow on roof and lawn, the New Year's firework, their settings and texts
// main 760 KB, 3D 844 KB on 2026-11-03: overhangs set by hand cut the walls under them (#921), slat-only blinds by their tilt (#920), a module glow on the top plate (#917)
// editor 976 KB on 2026-11-03: the winter pack on the extensions page (Advent candles by date) with its texts
// main 758 KB, editor 974 KB, card editor 288 KB on 2026-11-02: "only show while …" for furniture and its texts
// main 756 KB, editor 970 KB, card editor 286 KB on 2026-11-02: the room bar (a card per room with a light switch, the favourites before them) with its texts
// main 830 KB, 3D 870 KB, editor 1070 KB on 2026-11-05: duplicate floor, top-hung windows, camera pop-up, lift-and-slide doors
// 3D 900 KB, editor 1100 KB, card editor 340 KB on 2026-11-11: the styles (palettes, natural materials, wall colours, contact shadows)
// editor 1110 KB on 2026-11-15: the surroundings from the map – a small map to hide houses, starting an empty plan from the map, the picture aligned to the map – with their texts
// editor 1120 KB on 2026-11-14: the extensions page lists the add-ons that fit the home first and shows their prices (two lines in every language)
// editor 1140 KB, 3D 920 KB on 2026-11-15: furniture 3.4 – the shop's furniture as locked cards in the library, finishes (wood, fabric, fronts) and live parts of pack items (doors, drawers, levels, status lights)
// main 709.8 KB on 2026-11-15 (was 870.0): the 1130 texts only the editor needs moved to i18n-editor.ts in the editor bundle; card editor 179 KB
// 3D 926 KB on 2026-11-18: walls facing their own way (#1189), the sky's horizon beyond the map's far edge (#1203)
// editor 1160 KB on 2026-11-19: the card form asks what a card is for (tablet / phone) and holds the phone bar's options and own places
// 3D 928 KB on 2026-11-21: a finger or the mouse on a pin, a name or a glass card turns and zooms the house (#1248, #1271)
// 3D 940 KB on 2026-11-23: the fixes of 4.0.2 (camera cones over steps, a terrace's row on the map, robots across floors)
// locate 170 KB on 2026-11-25: it carries the wall maths of the plan, which grew by the rule for walls in line (#1326) – it had stood at 160.0
const BUDGET = { "neonplan3d.js": 870 * 1024, "neonplan3d-fun.js": 40 * 1024, "neonplan3d-voice.js": 60 * 1024, "neonplan3d-locate.js": 170 * 1024, "neonplan3d-osm.js": 20 * 1024, "neonplan3d-timetravel.js": 120 * 1024, "neonplan3d-3d.js": 940 * 1024, "neonplan3d-editor.js": 1160 * 1024, "neonplan3d-card-editor.js": 340 * 1024 };

copyFonts();
if (watch) {
  // in watch mode the hash is not tracked; a dev reload fetches the bundle anyway
  for (const c of [viewerConfig, editorConfig("dev", "dev", "dev", "dev"), cardEditorConfig, timeTravelConfig, funConfig, voiceConfig, locateConfig, osmConfig, mainConfig("dev", "dev", "dev", "dev", "dev", "dev", "dev")]) await (await context(c)).watch();
} else {
  clearViewerChunks();
  const viewer = await build(viewerConfig);
  await build(locateConfig);
  await build(osmConfig);
  await build(cardEditorConfig);
  const editor = editorConfig(hashOf(VIEWER_OUT), hashOf(locateConfig.outfile), hashOf(cardEditorConfig.outfile), hashOf(osmConfig.outfile));
  await build(editor);
  await build(timeTravelConfig);
  await build(funConfig);
  await build(voiceConfig);
  await build(importConfig);
  await build(mainConfig(hashOf(VIEWER_OUT), hashOf(editor.outfile), hashOf(cardEditorConfig.outfile), hashOf(timeTravelConfig.outfile), hashOf(funConfig.outfile), hashOf(voiceConfig.outfile), hashOf(locateConfig.outfile)));
  let over = false;
  // old Fire-tablet WebViews (Chrome before 91, e.g. Fully Kiosk on a Fire 7) throw on an optional call with spread
  // arguments, `a?.b(...x)` – the roof failed there; lowering the target for it would cost ~11 KB, so it is banned
  for (const file of Object.keys(BUDGET)) {
    const hit = readFileSync(`${out}/${file}`, "utf8").match(/\?\.(?:[\w$]+)?\(\.\.\./);
    if (hit) {
      over = true;
      console.log(`OLD-WEBVIEW ${file}: "${hit[0]}" breaks Chrome < 91 – write it as "if (a.b) a.b(...x)"`);
    }
  }
  // the same WebViews lack newer functions (Object.hasOwn and findLast from Chrome 93/97, the toSorted family from 110)
  // and dvh (108): our own sources may not use them, and dvh only inside @supports – a dvh line with var() is not
  // dropped by an old browser, it loses the whole height (the Fire 7 showed an empty panel; idea: CasaNeon)
  const NEWER = /\bObject\.hasOwn\(|\.findLast(?:Index)?\(|\.to(?:Sorted|Reversed|Spliced)\(/;
  const sources = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [`${dir}/${e.name}`] : []));
  for (const file of sources("src")) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      const newer = line.match(NEWER);
      const dvh = /\d+dvh\b/.test(line) && !line.includes("@supports") && !lines.slice(Math.max(0, i - 3), i).some((l) => l.includes("@supports"));
      if (newer || dvh) {
        over = true;
        console.log(`OLD-WEBVIEW ${file}:${i + 1}: ${newer ? `"${newer[0]}" is missing in old WebViews` : "dvh outside @supports (height: 100dvh)"}`);
      }
    });
  }
  // the 3D view: what always loads is its file and the chunks it imports at once (three.js); split-off parts load later
  const outputs = viewer.metafile.outputs;
  const key = Object.keys(outputs).find((k) => k.endsWith("/neonplan3d-3d.js"));
  const always = new Set([key]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const k of [...always]) for (const i of outputs[k].imports) if (i.kind === "import-statement" && !always.has(i.path)) always.add(i.path), (grew = true);
  }
  const later = Object.keys(outputs).filter((k) => !always.has(k));
  for (const k of later) console.log(`     ${k.split("/").pop()}: ${(outputs[k].bytes / 1024).toFixed(1)} KB (loads when needed)`);
  for (const k of [...always, ...later]) {
    const hit = readFileSync(k, "utf8").match(/\?\.(?:[\w$]+)?\(\.\.\./);
    if (hit) {
      over = true;
      console.log(`OLD-WEBVIEW ${k}: "${hit[0]}" breaks Chrome < 91`);
    }
  }
  const sizes = { "neonplan3d-3d.js": [...always].reduce((sum, k) => sum + outputs[k].bytes, 0) };
  for (const [file, limit] of Object.entries(BUDGET)) {
    const size = sizes[file] ?? statSync(`${out}/${file}`).size;
    const ok = size <= limit;
    over ||= !ok;
    console.log(`${ok ? "ok  " : "OVER"} ${file}: ${(size / 1024).toFixed(1)} KB (budget ${limit / 1024} KB)`);
  }
  // the import page loads once on a website, not on a wall tablet
  const importSize = statSync(importConfig.outfile).size;
  over ||= importSize > 160 * 1024;
  console.log(`${importSize <= 160 * 1024 ? "ok  " : "OVER"} site/import/neonplan-import.js: ${(importSize / 1024).toFixed(1)} KB (budget 160 KB)`);
  if (over) process.exit(1);
}
