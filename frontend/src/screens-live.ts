// "Bildschirme live" (Pro): what a screen shows beyond lit or dark – the running app's colour and the cover of a media
// player, and picture rules per entity state. Pure and without imports of the core's code, so the module of the pack
// mastershort.pro_screens can bring the very same code (step 1 of the Pro add-ons as modules: the core keeps this as
// the fallback for an installation without the module, with an unapproved one or one that fails).
import type { HassEntity, HomeAssistant } from "./types.ts";

export type Rgb = [number, number, number];

/** A picture rule as the screens see it (model.ts ScreenPicture). */
export interface PictureRule {
  entity: string;
  attribute?: string | null;
  state: string;
  image: string;
}

/** What "Bildschirme live" decides; the host draws it (screen, picture, camera snapshot) the same way for both. */
export interface ScreensLive {
  /** A lit media player's screen: the app's colour (null: dark) and the cover picture (null: none). */
  mediaScreen(st: HassEntity): { color: Rgb | null; picture: string | null };
  /** The rule whose picture a screen shows now: the first that matches, null when none does. */
  pictureRule(hass: HomeAssistant, rules: readonly PictureRule[]): PictureRule | null;
}

/** Glow colour of a TV screen for the app that is running (brand colours of common apps). */
export function appColor(st: HassEntity | undefined): Rgb | null {
  if (!st || st.state === "off" || st.state === "standby" || st.state === "unavailable" || st.state === "unknown") return null;
  const a = st.attributes;
  const text = `${a.app_name ?? ""} ${a.source ?? ""} ${a.app_id ?? ""}`.toLowerCase();
  if (text.includes("netflix")) return [0.9, 0.04, 0.08];
  if (text.includes("youtube")) return [1, 0.1, 0.15];
  if (text.includes("prime") || text.includes("amazon")) return [0.1, 0.6, 0.95];
  if (text.includes("disney")) return [0.2, 0.35, 1];
  if (text.includes("spotify")) return [0.12, 0.85, 0.4];
  if (text.includes("zdf") || text.includes("ard") || text.includes("mediathek")) return [1, 0.5, 0.1];
  return [0.22, 0.88, 1];
}

/** Whether a screen picture rule matches now: the state or attribute equals the value, or contains it (3+ chars); "*" always. */
export function pictureRuleMatches(hass: HomeAssistant, rule: { entity: string; attribute?: string | null; state: string }): boolean {
  const st = hass.states[rule.entity];
  if (!st) return false;
  const raw = rule.attribute ? st.attributes[rule.attribute] : st.state;
  if (raw === undefined || raw === null) return false;
  const value = String(raw).toLowerCase();
  const want = rule.state.trim().toLowerCase();
  return rule.state.trim() === "*" || value === want || (want.length >= 3 && value.includes(want));
}

/**
 * The rules in the order the editor shows them: grouped by entity and attribute, the groups in order of their first
 * rule. Adding a value to an earlier group put it behind the later groups' rules, so a later entity won although its
 * group stood below (#1507). The same list when it is in that order already.
 */
export function rulesInOrder<T extends { entity: string; attribute?: string | null }>(rules: readonly T[]): readonly T[] {
  const keyOf = (r: T) => `${r.entity}\u0000${r.attribute ?? ""}`;
  const first = new Map<string, number>();
  let sorted = true;
  let last = -1;
  for (const r of rules) {
    const k = keyOf(r);
    if (!first.has(k)) first.set(k, first.size);
    const g = first.get(k)!;
    if (g < last) sorted = false;
    last = Math.max(last, g);
  }
  if (sorted) return rules;
  return rules.map((r, i) => ({ r, i, g: first.get(keyOf(r))! })).sort((a, b) => a.g - b.g || a.i - b.i).map((x) => x.r);
}

/** The core's own "Bildschirme live" (the module brings the same). */
export const builtInScreensLive: ScreensLive = {
  mediaScreen: (st) => ({ color: appColor(st), picture: (st.attributes.entity_picture as string | undefined) ?? null }),
  pictureRule: (hass, rules) => rules.find((r) => pictureRuleMatches(hass, r)) ?? null,
};

const isRgb = (c: unknown): c is Rgb => Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === "number" && Number.isFinite(v));

/**
 * "Bildschirme live" from a module, guarded: whatever it throws or answers out of shape, the core's own answer stands
 * (a broken module never darkens a screen). Without a module the core's own.
 */
export function guardedScreensLive(fromModule: ScreensLive | null, warn: (err: unknown) => void = () => undefined): ScreensLive {
  if (!fromModule) return builtInScreensLive;
  return {
    mediaScreen(st) {
      try {
        const r = fromModule.mediaScreen(st);
        if (r && (r.color === null || isRgb(r.color)) && (r.picture === null || typeof r.picture === "string")) return { color: r.color, picture: r.picture };
        warn(new Error("mediaScreen answered out of shape"));
      } catch (err) {
        warn(err);
      }
      return builtInScreensLive.mediaScreen(st);
    },
    pictureRule(hass, rules) {
      try {
        const r = fromModule.pictureRule(hass, rules);
        if (r === null || rules.includes(r)) return r;
        warn(new Error("pictureRule answered a rule the screen does not have"));
      } catch (err) {
        warn(err);
      }
      return builtInScreensLive.pictureRule(hass, rules);
    },
  };
}
