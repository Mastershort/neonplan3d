/**
 * Own tap and long-press actions per device, set in a dashboard card's YAML (`device_actions`, by entity id). Without
 * the option nothing changes. Idea and first version by bpaludo (#1227, wish #1172), built anew.
 */
import { BUTTON_ACTIONS, type ButtonAction } from "./model.ts";

export type DeviceGesture = "tap" | "hold";

/** One gesture's own action: an own button's action, or "none" (the gesture does nothing). */
export interface DeviceAction {
  action: ButtonAction | "none";
  /** navigate: the path; more_info: another entity (left out: the device itself); service: "domain.service". */
  target?: string | null;
  /** service: its data; fire_dom_event: the event's detail. */
  data?: Record<string, unknown> | null;
}

export type DeviceActions = Partial<Record<DeviceGesture, DeviceAction>>;

/**
 * The own action for a device and gesture, or null for its default. A more_info without a target opens the device
 * itself. Anything that could not run (an unknown action, a navigate without a path, a service that is not
 * "domain.service") counts as not set, so a typo in the YAML never swallows a tap.
 */
export function deviceAction(actions: Record<string, DeviceActions> | null | undefined, entityId: string, gesture: DeviceGesture): DeviceAction | null {
  const raw: unknown = actions?.[entityId]?.[gesture];
  if (!raw || typeof raw !== "object") return null;
  const a = raw as { action?: unknown; target?: unknown; data?: unknown };
  if (a.action === "none") return { action: "none" };
  if (typeof a.action !== "string" || !(BUTTON_ACTIONS as readonly string[]).includes(a.action)) return null;
  const action = a.action as ButtonAction;
  const target = typeof a.target === "string" ? a.target.trim() : "";
  const data = a.data && typeof a.data === "object" && !Array.isArray(a.data) ? (a.data as Record<string, unknown>) : null;
  if (action === "more_info") return { action, target: target || entityId };
  if (action === "navigate") return target ? { action, target } : null;
  if (action === "service") return /^[a-z0-9_]+\.[a-z0-9_]+$/.test(target) ? { action, target, data } : null;
  return { action, target: target || null, data };
}

/** Whether an own action switches something (it then waits for a confirmation where the device asks first). */
export function switchesSomething(a: DeviceAction): boolean {
  return a.action === "service" || a.action === "fire_dom_event";
}
