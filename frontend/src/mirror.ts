// "3D in its own window": the editor opens the panel a second time (?mirror=<id>), and the two windows talk through a
// BroadcastChannel – the draft and the editor's view go there at once (no save, no round trip through Home Assistant),
// taps and drags in the 3D window come back to the editor. Both windows are the same browser and the same origin.

import type { Building } from "./model.ts";

/** What the 3D window shows, as the editor's 3D pane would show it. */
export interface MirrorView {
  floorId: string | null;
  /** The editor's tool (roof and energy show the whole house with its roof). */
  tool: string;
  wallMode: "auto" | "cut";
  style: string;
  fx: boolean;
  names: boolean;
  /** Furniture and devices may be dragged there (an admin in the editor). */
  furnish: boolean;
  furniture: string | null;
  device: string | null;
  room: string | null;
}

/** Editor → 3D window. The plan only goes along when it changed. */
export type ToMirror = { type: "state"; view: MirrorView; building?: Building } | { type: "bye" };

/** 3D window → editor. */
export type FromMirror =
  | { type: "hello" }
  | { type: "bye" }
  | { type: "select"; kind: "furniture" | "device"; id: string | null }
  | { type: "floor"; floorId: string | null }
  | { type: "room"; floorId: string | null; roomId: string | null }
  /** Tall walls or the cut: the editor keeps the choice, so both 3D views agree. */
  | { type: "walls"; mode: "auto" | "cut" }
  | { type: "move"; kind: "furniture" | "device"; id: string; x: number; z: number };

const ID = /^[a-z0-9]{6,16}$/;

/** The id of the pairing from the page address (?mirror=…), or null for a normal panel. */
export function mirrorId(search: string): string | null {
  const id = new URLSearchParams(search).get("mirror");
  return id && ID.test(id) ? id : null;
}

export function newMirrorId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, "0");
}

/** The panel's address with the pairing. */
export function mirrorUrl(path: string, id: string): string {
  return `${path}?mirror=${id}`;
}

/** The channel of one pairing; null where the browser has none (very old ones). */
export function mirrorChannel(id: string): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel(`neonplan3d-mirror-${id}`) : null;
  } catch {
    return null;
  }
}

export function mirrorSupported(): boolean {
  return typeof BroadcastChannel === "function";
}

export function sameView(a: MirrorView | null, b: MirrorView): boolean {
  if (!a) return false;
  return (Object.keys(b) as (keyof MirrorView)[]).every((k) => a[k] === b[k]);
}

const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A message from the 3D window, checked field by field (anything else is ignored). */
export function isFromMirror(m: unknown): m is FromMirror {
  if (!m || typeof m !== "object") return false;
  const o = m as Record<string, unknown>;
  switch (o.type) {
    case "hello":
    case "bye":
      return true;
    case "select":
      return (o.kind === "furniture" || o.kind === "device") && strOrNull(o.id);
    case "floor":
      return strOrNull(o.floorId);
    case "room":
      return strOrNull(o.floorId) && strOrNull(o.roomId);
    case "walls":
      return o.mode === "auto" || o.mode === "cut";
    case "move":
      return (o.kind === "furniture" || o.kind === "device") && str(o.id) && num(o.x) && num(o.z);
    default:
      return false;
  }
}

/** A message from the editor, checked the same way. */
export function isToMirror(m: unknown): m is ToMirror {
  if (!m || typeof m !== "object") return false;
  const o = m as Record<string, unknown>;
  if (o.type === "bye") return true;
  if (o.type !== "state" || !o.view || typeof o.view !== "object") return false;
  const v = o.view as Record<string, unknown>;
  const okView =
    strOrNull(v.floorId) &&
    str(v.tool) &&
    (v.wallMode === "auto" || v.wallMode === "cut") &&
    str(v.style) &&
    typeof v.fx === "boolean" &&
    typeof v.names === "boolean" &&
    typeof v.furnish === "boolean" &&
    strOrNull(v.furniture) &&
    strOrNull(v.device) &&
    strOrNull(v.room);
  if (!okView) return false;
  if (o.building === undefined) return true;
  const b = o.building as Record<string, unknown> | null;
  return !!b && typeof b === "object" && Array.isArray(b.floors) && !!b.settings && typeof b.settings === "object";
}

/** Tools that show the whole house with its roof (as in the editor's 3D pane). */
export function houseTool(tool: string): boolean {
  return tool === "roof" || tool === "energy";
}
