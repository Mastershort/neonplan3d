// Time travel: Home Assistant as it was at a moment. The registries, areas, floors, config and language
// stay the live ones (same objects); the states are rebuilt from the history. A state that did not change
// stays the very same object, so the 3D view – which compares the objects – only works on real changes.
// Live states never reach the past: what has no history stays as it was when the time travel began, and
// a live state change costs no more than a look at the registries.
// Nothing can be switched from the past: service calls throw, and only reading commands reach Home Assistant.

import type { HistoryRow } from "../trail.ts";
import type { HassEntity, HomeAssistant } from "../types.ts";
import { coverPosition } from "./cover.ts";
import { quantise, quantStep, seriesValue } from "./numeric.ts";
import { sunAt } from "./sun.ts";
import { Cursor, indexAt, type Series, type Timeline, type Track } from "./timeline.ts";

/** A service call or command that would change something, made while the past is shown. */
export class ReplayReadOnly extends Error {
  constructor(what: string) {
    super(`Time travel is read-only: ${what}`);
    this.name = "ReplayReadOnly";
  }
}

/** Websocket commands that only read (the rest is refused while replaying). */
export const WS_ALLOWED: ReadonlySet<string> = new Set([
  "neonplan3d/building/get",
  "neonplan3d/plans/list",
  "neonplan3d/image/get",
  "neonplan3d/packs/list",
  // a module's code (only read): modules synced while the time travel runs still load
  "neonplan3d/modules/code",
  "neonplan3d/timetravel/history",
  "history/history_during_period",
  "recorder/statistics_during_period",
]);
const SUBSCRIBE_ALLOWED: ReadonlySet<string> = new Set(["neonplan3d/building/subscribe", "neonplan3d/plans/subscribe"]);

/** Attributes that change over time: the live values must not show in the past (the history has its own). */
const DYNAMIC: Record<string, readonly string[]> = {
  light: ["brightness", "color_mode", "rgb_color", "color_temp_kelvin", "color_temp", "hs_color", "xy_color", "rgbw_color", "rgbww_color", "effect"],
  cover: ["current_position", "current_tilt_position"],
  climate: ["hvac_action", "current_temperature", "temperature", "target_temp_high", "target_temp_low", "current_humidity", "preset_mode", "fan_mode"],
  media_player: ["media_title", "media_artist", "media_album_name", "app_name", "app_id", "source", "volume_level", "is_volume_muted", "entity_picture", "media_content_id", "media_duration", "media_position", "media_position_updated_at", "media_series_title", "media_season", "media_episode", "media_channel"],
  weather: ["cloud_coverage", "wind_speed", "wind_speed_unit", "temperature", "humidity", "pressure", "wind_bearing", "visibility", "dew_point", "uv_index", "apparent_temperature", "precipitation"],
  fan: ["percentage", "preset_mode", "oscillating", "direction"],
  vacuum: ["battery_level", "status", "fan_speed"],
  water_heater: ["current_temperature", "temperature", "operation_mode"],
  humidifier: ["humidity", "current_humidity", "mode"],
  alarm_control_panel: ["changed_by"],
  lock: ["changed_by"],
  // a car's tracker: home or away only, never where
  device_tracker: ["latitude", "longitude", "gps_accuracy", "altitude", "course", "speed", "vertical_accuracy", "battery_level", "ip", "host_name", "mac", "zone", "in_zones"],
  sun: ["elevation", "azimuth", "rising", "next_rising", "next_setting", "next_dawn", "next_dusk", "next_noon", "next_midnight"],
};
/** Never part of the past: people and their trackers. */
const HIDDEN = ["person.", "device_tracker."];

const domainOf = (id: string) => id.slice(0, id.indexOf("."));

function withoutKeys(attrs: Record<string, unknown>, keys: readonly string[] | undefined): Record<string, unknown> {
  if (!keys?.some((k) => k in attrs)) return attrs;
  const out = { ...attrs };
  for (const k of keys) delete out[k];
  return out;
}

function refuse(what: string): never {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("fp3d-replay-blocked", { detail: { what } }));
  throw new ReplayReadOnly(what);
}

/**
 * A Home Assistant object that reads like the live one but cannot change anything: service calls throw,
 * websocket commands and subscriptions are limited to reading ones, the REST API to GET.
 */
export function readOnlyHass(live: HomeAssistant, states: Record<string, HassEntity>): HomeAssistant {
  const raw = live as unknown as Record<string, unknown>;
  const out = { ...live, states } as HomeAssistant & Record<string, unknown>;
  out.callService = (domain: string, service: string) => refuse(`${domain}.${service}`);
  out.callWS = <T>(msg: Record<string, unknown>): Promise<T> => (WS_ALLOWED.has(String(msg.type)) ? live.callWS<T>(msg) : refuse(String(msg.type)));
  out.connection = {
    subscribeMessage: <T>(cb: (msg: T) => void, msg: Record<string, unknown>) =>
      // a subscription is refused quietly and as a rejected promise: the views listen for voice and announcements in
      // the background and catch it; thrown at once it escaped them and filled the error reports
      SUBSCRIBE_ALLOWED.has(String(msg.type)) ? live.connection.subscribeMessage<T>(cb, msg) : Promise.reject(new ReplayReadOnly(String(msg.type))),
  };
  // Home Assistant's own cards may use the REST API: reading only
  for (const name of ["callApi", "callApiRaw"]) {
    const fn = raw[name];
    if (typeof fn === "function") out[name] = (method: string, ...rest: unknown[]) => (String(method).toUpperCase() === "GET" ? fn.call(live, method, ...rest) : refuse(`${method} ${String(rest[0])}`));
  }
  for (const name of ["sendWS", "fetchWithAuth"]) if (name in raw) out[name] = () => refuse(name);
  return out;
}

interface Slot {
  key: string;
  /** The live attributes it was made with (static ones such as the name and unit come from them). */
  attrs: Record<string, unknown> | undefined;
  obj: HassEntity;
}

export interface ReplayOptions {
  /** Every entity whose past is replayed (fetched; without data it reads "unknown"). */
  requested: Iterable<string>;
  /** The states when the time travel began (default: those of the first call): the rest stays at them. */
  states?: HomeAssistant["states"];
  /** Home Assistant's location, for the sun at the replayed moment. */
  location?: { lat: number; lon: number } | null;
  /** Trackers that are replayed although trackers are private: the cars' own (home or away only). */
  allowed?: Iterable<string>;
}

/** Domains whose short on–off pulses between two ticks flash (a light switched on for ten seconds). */
const FLASHY = new Set(["light", "switch", "input_boolean", "binary_sensor", "fan"]);

/** The replay of one fetched history: Home Assistant at any moment of it. */
export class Replay {
  readonly timeline: Timeline;
  cursor: Cursor;
  private readonly requested: string[];
  private readonly trackAt = new Map<string, number>();
  private readonly location: { lat: number; lon: number } | null;
  private readonly slots = new Map<string, Slot>();
  private readonly steps = new Map<string, number>();
  private live: HomeAssistant | null = null;
  /** The states when the time travel began; static attributes (name, unit) come from them. */
  private frozen: HomeAssistant["states"] | null;
  /** Everything that is not replayed, as it was at the start (people left out, cameras without a picture). */
  private base: Record<string, HassEntity> | null = null;
  private states: Record<string, HassEntity> = {};
  private hass: HomeAssistant | null = null;
  /** Entities that went on and back off between the last two moments (a tick at a high speed skips them). */
  pulses: string[] = [];

  constructor(timeline: Timeline, opts: ReplayOptions) {
    this.timeline = timeline;
    this.cursor = new Cursor(timeline);
    this.cursor.tracks.forEach((tr, i) => this.trackAt.set(tr.id, i));
    this.location = opts.location ?? null;
    this.frozen = opts.states ?? null;
    const allowed = new Set([...(opts.allowed ?? [])].filter((id) => id.startsWith("device_tracker.")));
    this.requested = [...new Set([...opts.requested, ...timeline.tracks.keys(), ...timeline.series.keys()])].filter((id) => allowed.has(id) || !HIDDEN.some((p) => id.startsWith(p)));
  }

  /**
   * Tracks were added to the timeline (an entity the recorder had nothing of got live rows): the cursor takes
   * them in. The rows of the other tracks stay where they were, so their states stay the same objects.
   */
  refresh(): void {
    const t = this.cursor.t;
    this.cursor = new Cursor(this.timeline);
    this.trackAt.clear();
    this.cursor.tracks.forEach((tr, i) => this.trackAt.set(tr.id, i));
    if (Number.isFinite(t)) this.cursor.at(t);
  }

  /** Home Assistant at t; the same object as last time when nothing changed. `jump`: no pulses are looked for. */
  hassAt(live: HomeAssistant, t: number, jump = true): HomeAssistant {
    const frozen = (this.frozen ??= live.states);
    let dirty = false;
    if (!this.base) {
      this.base = {};
      for (const [id, st] of Object.entries(frozen)) {
        if (HIDDEN.some((p) => id.startsWith(p))) continue;
        // a camera's picture is the live one: it does not belong into the past
        this.base[id] = id.startsWith("camera.") && st.attributes.entity_picture ? { ...st, attributes: withoutKeys(st.attributes, ["entity_picture", "access_token"]) } : st;
      }
      dirty = true;
    }
    // only the registries, the config or the language make a new object; a live state change does not
    if (!this.sameContext(live)) {
      this.live = live;
      dirty = true;
    }
    const prev = !jump && t > this.cursor.t && Number.isFinite(this.cursor.t) ? this.cursor.idx.slice() : null;
    this.cursor.at(t);
    this.pulses = prev ? this.findPulses(prev) : [];
    const changed: string[] = [];
    for (const id of this.requested) {
      const before = this.slots.get(id);
      const slot = this.slot(id, t, frozen[id], before);
      if (slot !== before) {
        this.slots.set(id, slot);
        changed.push(id);
      }
    }
    if (!dirty && !changed.length && this.hass) return this.hass;
    if (dirty) {
      this.states = { ...this.base };
      for (const id of this.requested) {
        const s = this.slots.get(id);
        if (s) this.states[id] = s.obj;
      }
    } else {
      this.states = { ...this.states };
      for (const id of changed) this.states[id] = this.slots.get(id)!.obj;
    }
    this.hass = readOnlyHass(this.live!, this.states);
    return this.hass;
  }

  /** Tracks that stand as before but changed and changed back in between (a light on for a moment). */
  private findPulses(prev: Int32Array): string[] {
    const out: string[] = [];
    const idx = this.cursor.idx;
    for (let i = 0; i < idx.length; i++) {
      const a = prev[i];
      const b = idx[i];
      if (a < 0 || b - a < 2) continue;
      const tr = this.cursor.tracks[i];
      if (!FLASHY.has(domainOf(tr.id))) continue;
      const s = tr.values[tr.vals[a]].s;
      if (tr.values[tr.vals[b]].s !== s) continue;
      for (let k = a + 1; k < b; k++)
        if (tr.values[tr.vals[k]].s !== s) {
          out.push(tr.id);
          break;
        }
    }
    return out;
  }

  /** The live object differs from the one in use only in its states (a state change, not a registry one). */
  private sameContext(live: HomeAssistant): boolean {
    const was = this.live as unknown as Record<string, unknown> | null;
    if (!was) return false;
    if (was === (live as unknown)) return true;
    const now = live as unknown as Record<string, unknown>;
    for (const k in now) if (k !== "states" && now[k] !== was[k]) return false;
    for (const k in was) if (!(k in now)) return false;
    return true;
  }

  /** The state of one entity at t (`start`: its state when the time travel began): the previous slot when it reads the same. */
  private slot(id: string, t: number, start: HassEntity | undefined, before: Slot | undefined): Slot {
    const i = this.trackAt.get(id);
    const series = this.timeline.series.get(id);
    let key: string;
    let make: () => HassEntity;
    if (id === "sun.sun" && this.location) {
      const at = sunAt(this.location.lat, this.location.lon, t);
      const el = Math.round(at.elevation * 2) / 2;
      const az = Math.round(at.azimuth * 2) / 2;
      const rising = sunAt(this.location.lat, this.location.lon, t + 600000).elevation > at.elevation;
      key = `${el}|${az}|${rising}`;
      make = () => ({
        entity_id: id,
        state: at.elevation > -0.833 ? "above_horizon" : "below_horizon",
        attributes: { ...withoutKeys(start?.attributes ?? {}, DYNAMIC.sun), elevation: el, azimuth: az, rising },
      });
    } else if (i !== undefined && this.cursor.idx[i] >= 0) {
      const track = this.cursor.tracks[i];
      const k = this.cursor.idx[i];
      const v = track.values[track.vals[k]];
      const pos = id.startsWith("cover.") ? this.coverPos(track, k, t) : null;
      key = pos === null ? `${k}` : `${k}:${pos}`;
      make = () => {
        const attrs = { ...withoutKeys(start?.attributes ?? {}, DYNAMIC[domainOf(id)]), ...(v.a ?? {}) };
        if (pos !== null) attrs.current_position = pos;
        if (id === "sun.sun" && attrs.elevation === undefined) Object.assign(attrs, { elevation: v.s === "above_horizon" ? 25 : -12, azimuth: 180 });
        // a state unchanged since before the window has no known change time (the window start is not one)
        const since = track.since[k];
        return since > this.timeline.start ? { entity_id: id, state: v.s, attributes: attrs, last_changed: new Date(since).toISOString() } : { entity_id: id, state: v.s, attributes: attrs };
      };
    } else if (series) {
      const value = seriesValue(series, t);
      const step = this.stepOf(id, series, start);
      const q = quantise(value, step);
      key = `n${q}`;
      make = () => ({ entity_id: id, state: q, attributes: start?.attributes ?? {}, last_changed: new Date(t).toISOString() });
    } else {
      // nothing recorded at t (before the first row, excluded from the recorder, or too new)
      key = "none";
      make = () => ({ entity_id: id, state: "unknown", attributes: withoutKeys(start?.attributes ?? {}, DYNAMIC[domainOf(id)]) });
    }
    // the attributes come from the states at the start, so the same key is the same object
    if (before && before.key === key && before.attrs === start?.attributes) return before;
    return { key, attrs: start?.attributes, obj: make() };
  }

  private coverPos(track: Track, k: number, t: number): number | null {
    const v = track.values[track.vals[k]];
    if (v.s !== "opening" && v.s !== "closing") return null;
    const pos = (x: { a: Record<string, unknown> | null }) => (typeof x.a?.current_position === "number" ? (x.a.current_position as number) : null);
    const next = k + 1 < track.times.length ? { t: track.times[k + 1], pos: pos(track.values[track.vals[k + 1]]) } : null;
    return coverPosition(t, { t: track.times[k], state: v.s, pos: pos(v) }, next);
  }

  private stepOf(id: string, series: Series, start: HassEntity | undefined): number {
    let step = this.steps.get(id);
    if (step === undefined) {
      const sample = series.mean.find((m) => !Number.isNaN(m)) ?? 0;
      step = quantStep(start?.attributes.unit_of_measurement, this.live?.entities?.[id]?.display_precision, sample);
      this.steps.set(id, step);
    }
    return step;
  }

  /** History rows of some entities between two moments (the state at `from` first), as Home Assistant answers them. */
  rows(ids: readonly string[], from: number, to: number): Record<string, HistoryRow[]> {
    const out: Record<string, HistoryRow[]> = {};
    for (const id of ids) {
      const track = this.timeline.tracks.get(id);
      if (!track) continue;
      const list: HistoryRow[] = [];
      for (let k = Math.max(0, indexAt(track.times, from)); k < track.times.length && track.times[k] <= to; k++) list.push({ s: track.values[track.vals[k]].s, lu: track.times[k] / 1000 });
      if (list.length) out[id] = list;
    }
    return out;
  }
}

/** Home Assistant at t from a fetched history (one-off; a session keeps a Replay to share unchanged states). */
export function createReplayHass(live: HomeAssistant, timeline: Timeline, t: number, opts: ReplayOptions = { requested: [] }): HomeAssistant {
  return new Replay(timeline, opts).hassAt(live, t);
}
