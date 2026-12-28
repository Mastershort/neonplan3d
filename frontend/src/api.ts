// Websocket calls to the backend (custom_components/neonplan3d/websocket.py).

import type { Previews } from "./library-index.ts";
import type { Building } from "./model.ts";
import type { FurniturePack } from "./packs.ts";
import type { Trial } from "./trial.ts";
import type { HomeAssistant } from "./types.ts";

/** The first floor plan, the one every installation had before there were several. */
export const MAIN_PLAN = "main";

// the main plan is asked for without naming it: right after an update the new frontend talks to the old backend
// until Home Assistant restarts, and that one does not know the field
const planOf = (plan: string | undefined) => (plan && plan !== MAIN_PLAN ? { plan } : {});

export async function fetchBuilding(
  hass: HomeAssistant,
  plan?: string,
): Promise<{ building: Building; revision: number; version?: string; plan?: string }> {
  return hass.callWS({ type: "neonplan3d/building/get", ...planOf(plan) });
}

/** Send a long text in pieces to a command that takes them (`upload`, `index`, `total`, `chunk`); the last answer. */
async function sendInPieces<T>(hass: HomeAssistant, type: string, text: string, extra: Record<string, unknown> = {}): Promise<T> {
  const total = Math.ceil(text.length / SAVE_PART_CHARS);
  const upload = `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
  let last: T | undefined;
  for (let index = 0; index < total; index++) last = await hass.callWS<T>({ type, upload, index, total, chunk: text.slice(index * SAVE_PART_CHARS, (index + 1) * SAVE_PART_CHARS), ...extra });
  return last as T;
}

/**
 * Save a plan. With `base` (the revision the edit was made on) Home Assistant refuses the save when the plan was
 * saved elsewhere meanwhile – the error's code is "stale_plan" (#1059). A backend older than that does not know
 * the field: the save is sent again without it.
 */
export async function saveBuilding(hass: HomeAssistant, building: Building, plan?: string, base?: number): Promise<number> {
  const baseOf = (withBase: boolean) => (withBase && base !== undefined && base >= 0 ? { base_revision: base } : {});
  const send = (withBase: boolean) => hass.callWS<{ revision: number }>({ type: "neonplan3d/building/save", building, ...planOf(plan), ...baseOf(withBase) });
  // a large plan goes in pieces (#1482); a backend that does not know them yet gets it whole, as before
  const text = JSON.stringify(building);
  if (text.length > SAVE_WHOLE_MAX) {
    try {
      return (await sendInPieces<{ revision?: number }>(hass, "neonplan3d/building/save_part", text, { ...planOf(plan), ...baseOf(true) })).revision ?? -1;
    } catch (err) {
      if ((err as { code?: unknown })?.code !== "unknown_command") throw err;
    }
  }
  try {
    return (await send(true)).revision;
  } catch (err) {
    if (base === undefined || !/extra keys not allowed.*base_revision/i.test(String((err as { message?: unknown })?.message ?? err))) throw err;
    return (await send(false)).revision;
  }
}

/**
 * Home Assistant takes 4 MiB in one message. A plan up to this many characters is saved in one message, as always;
 * a larger one is cut into pieces of its text. Characters, not bytes: an umlaut is two bytes and every quote in a
 * piece is escaped once more on the way, so both numbers leave plenty of room.
 */
export const SAVE_WHOLE_MAX = 1_500_000;
export const SAVE_PART_CHARS = 600_000;

/** A save was refused because the plan was saved elsewhere meanwhile. */
export function isStalePlan(err: unknown): boolean {
  return !!err && typeof err === "object" && (err as { code?: unknown }).code === "stale_plan";
}

export function subscribeBuilding(hass: HomeAssistant, callback: (revision: number) => void, plan?: string): Promise<() => Promise<void>> {
  return hass.connection.subscribeMessage<{ revision: number }>((msg) => callback(msg.revision), {
    type: "neonplan3d/building/subscribe",
    ...planOf(plan),
  });
}

/** Every plan's saves (their id and revision), for the views that keep the other plans at hand. */
export function subscribeAnyPlan(hass: HomeAssistant, callback: (plan: string, revision: number) => void): Promise<() => Promise<void>> {
  return hass.connection.subscribeMessage<{ revision: number; plan?: string }>((msg) => callback(msg.plan ?? MAIN_PLAN, msg.revision), {
    type: "neonplan3d/building/subscribe",
    plan: "*",
  });
}

/** Where a plan stands on the property: beside the main plan, x/y metres away, turned by rot degrees. */
export interface PlanSite {
  on: boolean;
  x: number;
  y: number;
  rot: number;
}

/** A floor plan in the list (no building): its name (null: the main plan's own word), icon and size. */
export interface PlanEntry {
  id: string;
  name: string | null;
  icon: string | null;
  site: PlanSite | null;
  created: number | null;
  revision: number;
  floors: number;
  rooms: number;
  furniture: number;
  /** Unix seconds, in the bin only. */
  deleted_at?: number;
}

export interface PlanList {
  plans: PlanEntry[];
  trash: PlanEntry[];
  locate_plan: string;
}

/** The floor plans; an older backend (before a restart after the update) knows only its one plan. */
export async function listPlans(hass: HomeAssistant): Promise<PlanList> {
  try {
    return await hass.callWS<PlanList>({ type: "neonplan3d/plans/list" });
  } catch {
    return { plans: [], trash: [], locate_plan: MAIN_PLAN };
  }
}

export function subscribePlans(hass: HomeAssistant, callback: (list: PlanList) => void): Promise<() => Promise<void>> {
  return hass.connection.subscribeMessage<PlanList>(callback, { type: "neonplan3d/plans/subscribe" });
}

/** A new plan: empty, a copy of another one, or one from a file. Returns its id. */
export async function createPlan(
  hass: HomeAssistant,
  name: string,
  from: { copyOf?: string; building?: Building; icon?: string | null } = {},
): Promise<string> {
  // a plan from a large file is more than Home Assistant takes in one message: the plan is made empty and then
  // saved in pieces (#1482); when that fails the empty plan goes again
  const large = !!from.building && !from.copyOf && JSON.stringify(from.building).length > SAVE_WHOLE_MAX;
  const res = await hass.callWS<{ plan: string }>({
    type: "neonplan3d/plans/create",
    name,
    ...(from.icon ? { icon: from.icon } : {}),
    ...(from.copyOf ? { copy_of: from.copyOf } : {}),
    ...(from.building && !large ? { building: from.building } : {}),
  });
  if (large) {
    try {
      await saveBuilding(hass, from.building!, res.plan);
    } catch (err) {
      await hass.callWS({ type: "neonplan3d/plans/delete", plan: res.plan }).catch(() => undefined);
      throw err;
    }
  }
  return res.plan;
}

export async function updatePlan(hass: HomeAssistant, plan: string, changes: { name?: string | null; icon?: string | null; site?: PlanSite | null }): Promise<void> {
  await hass.callWS({ type: "neonplan3d/plans/update", plan, ...changes });
}

export async function orderPlans(hass: HomeAssistant, plans: string[]): Promise<void> {
  await hass.callWS({ type: "neonplan3d/plans/order", plans });
}

/** Into the bin (30 days); restorePlan takes it back out. */
export async function deletePlan(hass: HomeAssistant, plan: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/plans/delete", plan });
}

export async function restorePlan(hass: HomeAssistant, plan: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/plans/restore", plan });
}

export async function setLocatePlan(hass: HomeAssistant, plan: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/plans/locate", plan });
}

/** A sentence Assist or the service `neonplan3d.ask` hands to the open views. */
export interface Ask {
  ask_id: string;
  text: string;
  /** Only the view with this screen name reacts (null: every open view). */
  screen: string | null;
  /** The view speaks its answer (a satellite that asked speaks itself). */
  speak: boolean;
  /** Plan rooms to fly into instead of a sentence ("Where is Torsten?": his room; "Who is home?": a tour). */
  show_rooms?: string[];
  /** The rooms are people's while people are shown to admins only: only an admin's view flies there. */
  admins_only?: boolean;
}

/** An announcement for the open screens (the service `neonplan3d.announce` with "On NeonPlan screens"). */
export interface ScreenAnnouncement {
  id: string;
  message: string;
  /** Only the views with these screen names (empty: every open view). */
  screens: string[];
}

/** The call to load the page again (the service `neonplan3d.reload_screens`, the editor's card templates). */
export interface ScreenReload {
  id: string;
  /** Only the views of these card templates (empty: every open view). */
  templates: string[];
  /** Only the views of this floor plan (templates belong to their plan). */
  plan?: string | null;
}

/** A style for the open screens (the action `neonplan3d.set_style`). */
export interface ScreenStyle {
  id: string;
  /** A style id or name; "" or "reset": back to the screen's own setting. */
  style: string;
  /** Only the views with these screen names (empty: every open view). */
  screens: string[];
  /** For this many minutes, then back (null: until changed). */
  minutes?: number | null;
}

/** What a view shows, for the card templates' overview of the open screens. */
export interface ViewInfo {
  kind: "panel" | "card" | "preview";
  screen?: string | null;
  template?: string | null;
  device?: string | null;
  version?: string | null;
  /** The floor plan it shows (left out for the main plan). */
  plan?: string | null;
}

/** An open NeonPlan view as the overview lists it. */
export interface OpenScreen extends ViewInfo {
  id: string;
  user: string | null;
  /** Unix seconds. */
  since: number;
  reloadable: boolean;
}

export function subscribeAsk(
  hass: HomeAssistant,
  callback: (ask: Ask) => void,
  onAnnounce?: (a: ScreenAnnouncement) => void,
  onReload?: (r: ScreenReload) => void,
  onStyle?: (st: ScreenStyle) => void,
  view?: ViewInfo,
): Promise<() => Promise<void>> {
  return hass.connection.subscribeMessage<Ask | { announce: ScreenAnnouncement } | { reload: ScreenReload } | { style: ScreenStyle }>(
    (ev) => {
      if ("announce" in ev) onAnnounce?.(ev.announce);
      else if ("reload" in ev) onReload?.(ev.reload);
      else if ("style" in ev) onStyle?.(ev.style);
      // a sentence (anything else, e.g. a message this view does not know yet, is left alone)
      else if (typeof (ev as Ask).text === "string") callback(ev as Ask);
    },
    { type: "neonplan3d/voice/subscribe", ...(onAnnounce ? { announce: true } : {}), ...(onReload ? { reload: true } : {}), ...(onStyle ? { style: true } : {}), ...(view ? { view } : {}) },
  );
}

/** The NeonPlan views open now (admins). */
export async function listScreens(hass: HomeAssistant): Promise<OpenScreen[]> {
  return (await hass.callWS<{ screens: OpenScreen[] }>({ type: "neonplan3d/screens/list" })).screens;
}

/** One open view loads its page again. */
export async function reloadScreen(hass: HomeAssistant, id: string): Promise<boolean> {
  return (await hass.callWS<{ sent: boolean }>({ type: "neonplan3d/screens/reload", screen_id: id })).sent;
}

/** Lets the open views of these card templates (none: every view) load their page again. */
export async function reloadScreens(hass: HomeAssistant, templates: string[] = []): Promise<void> {
  await hass.callService("neonplan3d", "reload_screens", templates.length ? { templates } : {});
}

/** The view's answer; `taken` is false when another view was first. */
export async function answerAsk(hass: HomeAssistant, askId: string, text: string, answered: boolean): Promise<boolean> {
  const res = await hass.callWS<{ taken: boolean }>({ type: "neonplan3d/voice/answer", ask_id: askId, text, answered });
  return res.taken;
}

export async function fetchImage(hass: HomeAssistant, imageId: string): Promise<string> {
  const res = await hass.callWS<{ data: string }>({ type: "neonplan3d/image/get", image_id: imageId });
  return res.data;
}

export async function storeImage(hass: HomeAssistant, imageId: string, data: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/image/set", image_id: imageId, data });
}

export interface Snapshot {
  id: string;
  revision: number;
  /** Unix time in seconds. */
  saved_at: number;
  floors: number;
  rooms: number;
  furniture: number;
}

export async function listHistory(hass: HomeAssistant, plan?: string): Promise<Snapshot[]> {
  const res = await hass.callWS<{ snapshots: Snapshot[] }>({ type: "neonplan3d/history/list", ...planOf(plan) });
  return res.snapshots;
}

export async function takeSnapshot(hass: HomeAssistant, plan?: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/history/snapshot", ...planOf(plan) });
}

export async function restoreSnapshot(hass: HomeAssistant, snapshotId: string, plan?: string): Promise<number> {
  const res = await hass.callWS<{ revision: number }>({ type: "neonplan3d/history/restore", snapshot_id: snapshotId, ...planOf(plan) });
  return res.revision;
}

export async function listPacks(hass: HomeAssistant): Promise<FurniturePack[]> {
  const res = await hass.callWS<{ packs: FurniturePack[] }>({ type: "neonplan3d/packs/list" });
  return res.packs;
}

export interface ImportedPack {
  id: string;
  name: string;
  publisher: string;
  licensee: string | null;
  items: number;
  /** Module code that waits for an admin's approval on the extensions page before it runs. */
  approval?: boolean;
}

/** A module's code for an admin to read before approving it (the installed code or the waiting update). */
export interface ModuleReview {
  id: string;
  name: string;
  publisher: string;
  licensee: string | null;
  release: number;
  api: number;
  kind: string;
  sha: string;
  code: string;
}

export function reviewModule(hass: HomeAssistant, packId: string, pending: boolean): Promise<ModuleReview> {
  return hass.callWS<ModuleReview>({ type: "neonplan3d/modules/review", pack_id: packId, pending });
}

/** Approves exactly the reviewed code (by its fingerprint); from then on it runs. */
export async function approveModule(hass: HomeAssistant, packId: string, sha: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/modules/approve", pack_id: packId, sha });
}

/** Import a pack file; the backend checks its signature (errors carry a code, e.g. "bad_signature"). */
export async function importPack(hass: HomeAssistant, text: string): Promise<ImportedPack> {
  return hass.callWS<ImportedPack>({ type: "neonplan3d/packs/import", pack: text });
}

export async function removePack(hass: HomeAssistant, packId: string): Promise<void> {
  await hass.callWS({ type: "neonplan3d/packs/remove", pack_id: packId });
}

/** A bought pack as the shop lists it, with the release installed here (null = not installed). */
export interface CatalogPack {
  id: string;
  name: string;
  release: number;
  url: string;
  installed: number | null;
  /** A module update was fetched and waits for the admin's approval (installed counts it already). */
  waits?: boolean;
  /** It comes with the free trial (not bought): it ends with the trial. */
  trial?: boolean;
}

/** A pack or Pro add-on in the shop the customer does not own yet. */
export interface ShopOffer {
  id: string;
  name: string;
  teaser: string;
  image: string | null;
  url: string;
  kind: "pack" | "pro" | "bundle" | "fun";
  price: string;
  new: boolean;
  /** The Supporter Pass (its tile mentions NeonPlan Print); missing from older shops. */
  supporter_pass?: boolean;
  /** Not sold on its own (a furniture workshop kit): it comes with the Supporter Pass at `pass_url`. */
  pass_only?: boolean;
  pass_url?: string | null;
}

/** The customer's loyalty code: a discount on further purchases. */
export interface ShopLoyalty {
  code: string;
  percent: number;
}

/** Ids of the offers seen on the extensions page (the tab shows a dot for new ones). */
const SEEN_OFFERS = "neonplan3d.seenOffers";

export function unseenOffers(offers: readonly ShopOffer[]): ShopOffer[] {
  let seen: string[] = [];
  try {
    seen = JSON.parse(localStorage.getItem(SEEN_OFFERS) ?? "[]") as string[];
  } catch {
    // no storage: every offer counts as new for this page
  }
  return offers.filter((o) => !seen.includes(o.id));
}

export function markOffersSeen(offers: readonly ShopOffer[]): void {
  try {
    localStorage.setItem(SEEN_OFFERS, JSON.stringify(offers.map((o) => o.id)));
  } catch {
    // no storage: nothing to remember
  }
}

/** A pack update installed from the shop (shown once on the extensions page). */
export interface PackUpdate {
  id: string;
  name: string;
  release: number;
  added: number;
  at: number;
}

const SEEN_UPDATES = "neonplan3d.seenUpdates";

export function unseenUpdates(updates: readonly PackUpdate[]): PackUpdate[] {
  let seen: string[] = [];
  try {
    seen = JSON.parse(localStorage.getItem(SEEN_UPDATES) ?? "[]") as string[];
  } catch {
    // no storage: every update counts as new for this page
  }
  return updates.filter((u) => !seen.includes(`${u.id}@${u.release}`));
}

export function markUpdatesSeen(updates: readonly PackUpdate[]): void {
  try {
    localStorage.setItem(SEEN_UPDATES, JSON.stringify(updates.map((u) => `${u.id}@${u.release}`)));
  } catch {
    // no storage: nothing to remember
  }
}

/** A shop link that brings the loyalty code into the cart. */
export function offerLink(url: string, loyalty: ShopLoyalty | null): string {
  if (!loyalty) return url;
  return `${url}${url.includes("?") ? "&" : "?"}np_coupon=${encodeURIComponent(loyalty.code)}`;
}

/** The shop connection: this installation's fingerprint, the key's state and the bought packs. */
export interface LicenseStatus {
  instance: string;
  active: boolean;
  key_hint: string | null;
  licensee: string | null;
  checked_at: number | null;
  error: string | null;
  shop_url: string;
  packs: CatalogPack[];
  /** Packs and Pro add-ons not owned yet (empty without a key or with an older shop). */
  offers?: ShopOffer[];
  loyalty?: ShopLoyalty | null;
  /** Supporter-Pass holders: the code that unlocks the supporter role on Discord (/supporter). */
  supporter?: { code: string; until: string | null } | null;
  /** The shop's newsletter invitation (taster packs as a thank-you): only while the customer has not signed up. */
  newsletter?: { url: string } | null;
  /** Pack updates installed from the shop, newest last. */
  updates?: PackUpdate[];
  /** The free trial of all extensions (4.1, see trial.ts); null without a key or from an older shop. */
  trial?: Trial | null;
}

/** The shop's furniture previews (pictures and names of every pack's items, never the models): the library
 * shows the ones not owned with a lock. The integration fetches them at most once a day; empty without the shop. */
export function getPreviews(hass: HomeAssistant): Promise<Previews> {
  return hass.callWS<Previews>({ type: "neonplan3d/previews/get" });
}

export function getLicense(hass: HomeAssistant): Promise<LicenseStatus> {
  return hass.callWS<LicenseStatus>({ type: "neonplan3d/license/get" });
}

/** Bind this installation to a customer key (errors carry the shop's code, e.g. "invalid_key"). */
export function activateLicense(hass: HomeAssistant, key: string): Promise<LicenseStatus> {
  return hass.callWS<LicenseStatus>({ type: "neonplan3d/license/activate", key });
}

export function removeLicense(hass: HomeAssistant): Promise<LicenseStatus> {
  return hass.callWS<LicenseStatus>({ type: "neonplan3d/license/remove" });
}

export function refreshLicense(hass: HomeAssistant): Promise<LicenseStatus> {
  return hass.callWS<LicenseStatus>({ type: "neonplan3d/license/refresh" });
}

/**
 * Start the free trial of all extensions: the integration asks the shop, then installs every pack the trial brings
 * (this takes a while). Errors carry the shop's code: "trial_used", "trial_not_free", "trial_version".
 */
export function startTrial(hass: HomeAssistant): Promise<LicenseStatus> {
  return hass.callWS<LicenseStatus>({ type: "neonplan3d/license/trial_start" });
}

/** A full backup file: the plan, the packs with their signatures and every stored picture. */
export interface BackupFile {
  format: "neonplan3d-backup";
  /** 2: with every floor plan (`building` stays the main plan, so a version-1 reader still restores that). */
  version: 1 | 2;
  exported_at?: string;
  building: Building;
  packs?: FurniturePack[];
  images?: Record<string, string>;
  main?: { name: string | null; icon: string | null; site: PlanSite | null };
  plans?: (Omit<PlanEntry, "revision" | "floors" | "rooms" | "furniture"> & { building: Building })[];
}

export function fetchBackup(hass: HomeAssistant): Promise<Pick<BackupFile, "format" | "version" | "building" | "packs" | "main" | "plans">> {
  return hass.callWS({ type: "neonplan3d/backup/export" });
}

/** Home Assistant takes 4 MiB in one message; a restore larger than this goes in pieces (characters, with room to spare). */
export const RESTORE_WHOLE_MAX = 2_500_000;

/**
 * Replace plans and packs from a backup (pictures follow one by one); packs that fail their check are skipped.
 * A backup with many packs is larger than Home Assistant takes in one message – the connection dropped and the
 * restore failed (#1213): then the plans go first, without packs, and every pack follows on its own through the
 * ordinary import, which checks its signature and its installation as the restore does.
 */
export async function restoreBackup(
  hass: HomeAssistant,
  backup: Pick<BackupFile, "building" | "packs" | "main" | "plans">,
): Promise<{ revision: number; building: Building; packs: number; skipped: { id: string; reason: string }[] }> {
  type Result = { revision: number; building: Building; packs: number; skipped: { id: string; reason: string }[] };
  const { building, packs = [], main, plans } = backup;
  const rest = plans ? { plans, ...(main ? { main } : {}) } : {};
  const whole = { type: "neonplan3d/backup/import", building, packs, ...rest };
  if (JSON.stringify(whole).length <= RESTORE_WHOLE_MAX) return hass.callWS<Result>(whole);
  // the plans alone can be too large as well (#1482): then they go in pieces of their text; a backend that does not
  // know the pieces yet gets them whole, as before
  const plansOnly = JSON.stringify({ building, packs: [], ...rest });
  let res: Result | undefined;
  if (plansOnly.length > RESTORE_WHOLE_MAX) {
    try {
      res = await sendInPieces<Result>(hass, "neonplan3d/backup/import_part", plansOnly);
    } catch (err) {
      if ((err as { code?: unknown })?.code !== "unknown_command") throw err;
    }
  }
  res ??= await hass.callWS<Result>({ ...whole, packs: [] });
  const skipped = [...res.skipped];
  let count = 0;
  for (const pack of packs) {
    const { source, signature } = pack as FurniturePack & { source?: unknown; signature?: unknown };
    if (!source || !signature) {
      skipped.push({ id: pack.id, reason: "unsigned" });
      continue;
    }
    try {
      await importPack(hass, JSON.stringify({ payload: source, signature }));
      count++;
    } catch (err) {
      const e = (err ?? {}) as { code?: string | number; error?: { code?: string | number } };
      skipped.push({ id: pack.id, reason: String(e.code ?? e.error?.code ?? "failed") });
    }
  }
  return { ...res, packs: count, skipped };
}

/** Fetch a bought pack from the shop, signed for this installation (also updates it). */
export function installPack(hass: HomeAssistant, packId: string): Promise<ImportedPack & { release: number }> {
  return hass.callWS<ImportedPack & { release: number }>({ type: "neonplan3d/packs/install", pack_id: packId });
}

/** The opt-in reports ("help improve NeonPlan"): the setting and the exact next daily report. */
export interface DiagnosticsStatus {
  enabled: boolean;
  /** Unix time in seconds of the last daily report (or of switching on). */
  last_daily: number | null;
  /** Reports went out under this or an earlier id and can be deleted on the server. */
  can_delete: boolean;
  preview: Record<string, unknown>;
  endpoint: string;
}

export async function getDiagnostics(hass: HomeAssistant): Promise<DiagnosticsStatus> {
  return hass.callWS<DiagnosticsStatus>({ type: "neonplan3d/diagnostics/get" });
}

export async function setDiagnostics(hass: HomeAssistant, enabled: boolean): Promise<DiagnosticsStatus> {
  return hass.callWS<DiagnosticsStatus>({ type: "neonplan3d/diagnostics/set", enabled });
}

/** Ask the server to delete what was sent, forget the id and switch off (fails when the server is unreachable). */
export async function deleteDiagnostics(hass: HomeAssistant): Promise<DiagnosticsStatus> {
  return hass.callWS<DiagnosticsStatus>({ type: "neonplan3d/diagnostics/delete" });
}

export type SentenceMode = "distinct" | "all" | "off";

/** Which sentences Assist hands to NeonPlan (the sentence files Home Assistant reads). */
export async function getVoiceSettings(hass: HomeAssistant): Promise<{ sentences: SentenceMode }> {
  return hass.callWS({ type: "neonplan3d/voice/settings" });
}

export async function setVoiceSentences(hass: HomeAssistant, sentences: SentenceMode): Promise<{ sentences: SentenceMode; kept?: string[] }> {
  return hass.callWS({ type: "neonplan3d/voice/settings/set", sentences });
}
