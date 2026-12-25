// Main bundle: sidebar panel, dashboard card and editor. three.js is loaded separately on demand.

import "./polyfills.ts";
import { registerFonts } from "./fonts.ts";
import "./panel.ts";
import "./card.ts";
import { micProbeAsked } from "./load-voice.ts";
import * as i18n from "./i18n.ts";

// the editor bundle uses this one copy of the texts (and the languages loaded already) instead of bundling its own:
// some 140 KB less for it, and a language file is fetched once (build.mjs, plugin "shared-i18n")
(globalThis as { __fp3dI18n?: typeof i18n }).__fp3dI18n = i18n;

registerFonts();
// note "?fp3d_mic=1" before Home Assistant forwards the address to a dashboard and drops it
micProbeAsked();
