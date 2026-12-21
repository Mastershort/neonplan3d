// 3Dconnexion SpaceMouse over WebHID (Chrome, Edge; secure context only).
// One shared reader for the page: every viewer's OrbitControls reads the latest axes from it.
// Permission is asked once with requestSpaceMouse() (needs a click); afterwards the browser hands the
// device over by itself (getDevices / connect), also after a reload.

/** Six axes, each about -1 … 1 (dead zone already removed). */
export interface SpaceAxes {
  /** cap pushed right */
  tx: number;
  /** cap pushed away from you (forward) */
  ty: number;
  /** cap pulled up */
  tz: number;
  /** cap tilted forward (nose down) */
  rx: number;
  /** cap rolled right */
  ry: number;
  /** cap twisted clockwise, seen from above */
  rz: number;
}

/** Logitech (older SpaceNavigator / SpaceMouse) and 3Dconnexion. */
export const SPACE_VENDORS = [0x046d, 0x256f];
const FILTERS = SPACE_VENDORS.map((vendorId) => ({ vendorId, usagePage: 0x01, usage: 0x08 }));
/** Raw values reach about ±350. */
const FULL = 350;
const DEAD = 0.06;
/** Without a report for this long the cap counts as released (a lost final zero report). */
const IDLE_MS = 250;

const ZERO: SpaceAxes = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 };

function axis(v: number): number {
  const a = Math.max(-1, Math.min(1, v / FULL));
  if (Math.abs(a) < DEAD) return 0;
  // the dead zone is cut out, so the motion starts softly instead of jumping
  return Math.sign(a) * ((Math.abs(a) - DEAD) / (1 - DEAD)) ** 1.5;
}

/**
 * Apply one HID input report to the axes. Report 1 holds the translation (and on newer devices the rotation
 * too, 12 bytes); report 2 the rotation. Device axes: x right, y towards you, z down; the result is turned into
 * the meaning of SpaceAxes (forward and up positive).
 */
export function parseReport(reportId: number, data: DataView, into: SpaceAxes): boolean {
  const i16 = (o: number) => (data.byteLength >= o + 2 ? data.getInt16(o, true) : 0);
  if (reportId === 1 && data.byteLength >= 6) {
    into.tx = axis(i16(0));
    into.ty = axis(-i16(2));
    into.tz = axis(-i16(4));
    if (data.byteLength >= 12) {
      into.rx = axis(i16(6));
      into.ry = axis(i16(8));
      into.rz = axis(i16(10));
    }
    return true;
  }
  if (reportId === 2 && data.byteLength >= 6) {
    into.rx = axis(i16(0));
    into.ry = axis(i16(2));
    into.rz = axis(i16(4));
    return true;
  }
  return false;
}

// --- minimal WebHID typings (not in lib.dom yet)
interface HidDevice {
  opened: boolean;
  vendorId: number;
  productName: string;
  open(): Promise<void>;
  addEventListener(type: "inputreport", fn: (e: { reportId: number; data: DataView }) => void): void;
}
interface Hid {
  getDevices(): Promise<HidDevice[]>;
  requestDevice(o: { filters: object[] }): Promise<HidDevice[]>;
  addEventListener(type: "connect" | "disconnect", fn: (e: { device: HidDevice }) => void): void;
}

function hid(): Hid | null {
  return (navigator as unknown as { hid?: Hid }).hid ?? null;
}

/** WebHID is there (Chrome/Edge on https or localhost). */
export function spaceMouseSupported(): boolean {
  return hid() !== null;
}

class Reader {
  readonly axes: SpaceAxes = { ...ZERO };
  private last = 0;
  private started = false;
  private readonly listeners = new Set<() => void>();
  private readonly devices = new Set<HidDevice>();

  /** Called on every report while the cap moves: a viewer wakes up its render loop. */
  listen(fn: () => void): () => void {
    this.start();
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The cap is off centre right now. */
  get moving(): boolean {
    if (performance.now() - this.last > IDLE_MS) return false;
    const a = this.axes;
    return a.tx !== 0 || a.ty !== 0 || a.tz !== 0 || a.rx !== 0 || a.ry !== 0 || a.rz !== 0;
  }

  /** A report came in a moment ago (the driver's own wheel events are ignored meanwhile). */
  get recent(): boolean {
    return performance.now() - this.last < IDLE_MS;
  }

  get connected(): boolean {
    return this.devices.size > 0;
  }

  async add(device: HidDevice): Promise<void> {
    if (!SPACE_VENDORS.includes(device.vendorId) || this.devices.has(device)) return;
    this.devices.add(device);
    try {
      if (!device.opened) await device.open();
    } catch (err) {
      this.devices.delete(device);
      console.warn("NeonPlan 3D: SpaceMouse could not be opened", err);
      return;
    }
    device.addEventListener("inputreport", (e) => {
      if (!parseReport(e.reportId, e.data, this.axes)) return;
      this.last = performance.now();
      for (const fn of this.listeners) fn();
    });
  }

  start(): void {
    const h = hid();
    if (this.started || !h) return;
    this.started = true;
    h.addEventListener("connect", (e) => void this.add(e.device));
    h.addEventListener("disconnect", (e) => {
      this.devices.delete(e.device);
      Object.assign(this.axes, ZERO);
    });
    void h.getDevices().then((list) => list.forEach((d) => void this.add(d)));
  }
}

/** One reader per page, even when the panel and the 3D view come from separately built bundles. */
const g = globalThis as unknown as { __neonplanSpaceMouse?: Reader };
export const spaceMouse: Reader = (g.__neonplanSpaceMouse ??= new Reader());

/**
 * Ask the browser for a SpaceMouse (shows its device picker; call it straight from a click).
 * Resolves with the device name, or null when nothing was chosen.
 */
export async function requestSpaceMouse(): Promise<string | null> {
  const h = hid();
  if (!h) return null;
  const list = await h.requestDevice({ filters: FILTERS });
  spaceMouse.start();
  for (const d of list) await spaceMouse.add(d);
  return list[0]?.productName ?? null;
}
