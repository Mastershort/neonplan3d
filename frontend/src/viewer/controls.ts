// Orbit camera with inertia, pinch zoom, two-finger pan, taps and smooth flights.
// The owner calls update() each frame; it returns true while something still moves.

import { PerspectiveCamera, Vector3 } from "three";
import { spaceMouse } from "./spacemouse.ts";

export interface OrbitView {
  target: Vector3;
  radius: number;
  /** azimuth around +y, radians */
  theta: number;
  /** polar angle from +y, radians */
  phi: number;
}

export interface ControlEvents {
  change(): void;
  tap(x: number, y: number): void;
  doubleTap(x: number, y: number): void;
  /** Press without moving for HOLD_MS; the following release is no tap. */
  hold(x: number, y: number): void;
  /** Pointer down: return true to take the pointer (drag an object instead of turning the view). */
  grab?(x: number, y: number): boolean;
  drag?(x: number, y: number): void;
  drop?(): void;
  /** A short right click (with rightClickBack on): one step back. */
  back?(): void;
  /**
   * A one-finger drag starts at (x, y) moving by (dx, dy): return true to take it as a swipe on an
   * object (dimming a lamp, moving a blind) instead of turning the view. Moves then report the
   * vertical distance from the start (pixels, down positive).
   */
  swipeStart?(x: number, y: number, dx: number, dy: number): boolean;
  swipeMove?(dy: number): void;
  swipeEnd?(): void;
}

const HOLD_MS = 500;
/** How far a finger on a label, a pin or a glass card travels before it turns the house instead (px, #1248). */
const GUEST_DRAG = 8;
/**
 * A move or wheel event this old when it is handled waited out a freeze (building the house just after
 * opening, a slow tablet): it is dropped, not replayed – replayed, the view caught up seconds later and landed
 * somewhere else in the house (#712). A second, so a slow wall tablet (a frame of half a second) still turns.
 */
const STALE_MS = 1000;

/** The event waited longer than STALE_MS to be handled (timestamps on the performance clock, as all browsers now). */
export function stale(e: { timeStamp: number }, now: number): boolean {
  const age = now - e.timeStamp;
  return age > STALE_MS && age < 60_000;
}

/** SpaceMouse speeds at full deflection: turning (rad/s), tilting (rad/s), panning (view heights/s), zooming (e-folds/s). */
const SPACE_TURN = 1.8;
const SPACE_TILT = 1.0;
const SPACE_PAN = 0.9;
const SPACE_ZOOM = 1.4;

const MIN_PHI = 0.12;
const MAX_PHI = 1.35;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Whether a pointer that went down along this event path belongs to something used with a pointer of its own – a
 * field, a slider, a list that scrolls – rather than turning the house. The path is followed up to the picture's
 * host and crosses shadow roots: the event's target alone is only the outermost component there, so a cover's
 * slider in the room panel turned the house while it was moved (#1405).
 */
export function ownUse(path: readonly EventTarget[], host: EventTarget, scrolls: (n: HTMLElement) => boolean): boolean {
  for (const n of path) {
    if (n === host) return false;
    const el = n as HTMLElement;
    if (typeof el.tagName !== "string") continue;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.getAttribute?.("role") === "slider") return true;
    if (el.scrollHeight > el.clientHeight + 1 && scrolls(el)) return true;
  }
  return false;
}

export class OrbitControls {
  view: OrbitView = { target: new Vector3(), radius: 16, theta: -0.6, phi: 0.85 };
  minRadius = 2;
  maxRadius = 80;
  /**
   * A drag with the left mouse button turns the view (default). Off (the editor's wall view): the left button is
   * kept for furniture, the middle and right buttons turn the view instead of panning it; fingers are unchanged.
   */
  leftDragTurns = true;
  /** 3D lock (idea from dlavrantonis' fork): the angle stays put – a drag moves the view, zooming still works. */
  angleLock = false;
  /** A short right click goes one step back (room → floor → house) instead of tapping (a setting, default off). */
  rightClickBack = false;

  private pointers = new Map<number, { x: number; y: number; button: number; type: string }>();
  private velocity = { theta: 0, phi: 0 };
  private flight: { from: OrbitView; to: OrbitView; start: number; duration: number } | null = null;
  private down: { x: number; y: number; time: number; moved: boolean } | null = null;
  private lastTap = 0;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private held = false;
  /** An object is being dragged: moves go to events.drag instead of the camera. */
  private grabbing = false;
  /** A swipe on an object: vertical moves go to events.swipeMove. */
  private swiping: { startY: number } | null = null;
  private pinch: { dist: number; mid: [number, number] } | null = null;
  private readonly el: HTMLElement;
  private readonly camera: PerspectiveCamera;
  private readonly events: ControlEvents;
  private readonly listeners: [string, EventListener][] = [];
  private readonly guestListeners: [EventTarget, string, EventListener][] = [];
  /** Fingers down on an element over the picture (see watchGuests), and when one of them last zoomed. */
  private guests = new Map<number, { x: number; y: number; x0: number; y0: number; type: string; button: number }>();
  private guestPinchAt = -1e9;
  /** Stops listening to the SpaceMouse (dispose). */
  private readonly unlistenSpace: () => void;
  private spaceLast = 0;

  constructor(el: HTMLElement, camera: PerspectiveCamera, events: ControlEvents) {
    this.el = el;
    this.camera = camera;
    this.events = events;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.listeners.push([type, fn as EventListener]);
    };
    on("pointerdown", (e) => this.onDown(e));
    on("pointermove", (e) => this.onMove(e));
    on("pointerup", (e) => this.onUp(e));
    on("pointercancel", (e) => this.onUp(e));
    on("wheel", (e) => this.onWheel(e), { passive: false });
    on("contextmenu", (e) => e.preventDefault());
    this.watchGuests();
    // a SpaceMouse report wakes the render loop; update() then moves the view while the cap is off centre
    this.unlistenSpace = spaceMouse.listen(() => {
      if (this.el.isConnected) this.events.change();
    });
  }

  /**
   * Fingers on what lies over the picture – a floor's label, a pin, a glass card – count for a pinch as well. They
   * never reached the canvas, so with the house full of labels and pins two fingers rarely both met free picture and
   * the house could be turned but not zoomed. Such a finger is a guest: alone it does what its element does; with a
   * second finger down, both zoom and pan, and the element's own click is left out.
   */
  private watchGuests(): void {
    const host = this.el.parentElement;
    if (!host || typeof window === "undefined") return;
    const add = (target: EventTarget, type: string, fn: (e: PointerEvent) => void) => {
      target.addEventListener(type, fn as EventListener, true);
      this.guestListeners.push([target, type, fn as EventListener]);
    };
    const scrolls = (n: HTMLElement) => /auto|scroll/.test(getComputedStyle(n).overflowY);
    const owned = (e: Event) => ownUse(e.composedPath?.() ?? [e.target as EventTarget], host, scrolls);
    add(host, "pointerdown", (e) => {
      if ((e.pointerType !== "touch" && e.pointerType !== "mouse") || e.target === this.el || this.grabbing || this.swiping) return;
      if (owned(e)) return;
      this.guests.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, type: e.pointerType, button: e.button });
      this.joinGuests();
    });
    // the wheel over a pin, a name or a glass card zooms the house: it never reached the picture, so zooming stopped
    // wherever the pointer happened to rest (#1271)
    add(host, "wheel", ((e: WheelEvent) => {
      if (e.target === this.el || this.grabbing || this.swiping || owned(e)) return;
      this.onWheel(e);
    }) as unknown as (e: PointerEvent) => void);
    add(window, "pointermove", (e) => {
      const g = this.guests.get(e.pointerId);
      if (!g) return;
      g.x = e.clientX;
      g.y = e.clientY;
      if (this.pointers.has(e.pointerId)) this.onMove(e);
      else this.dragGuest(e, g);
    });
    const up = (e: PointerEvent) => {
      if (!this.guests.delete(e.pointerId) || !this.pointers.delete(e.pointerId)) return;
      if (this.pointers.size < 2) this.pinch = null;
      this.guestPinchAt = performance.now();
      this.events.change();
    };
    add(window, "pointerup", up);
    add(window, "pointercancel", up);
    // the element under a finger that zoomed is not tapped
    add(host, "click", ((e: Event) => {
      if (performance.now() - this.guestPinchAt > 500) return;
      e.stopPropagation();
      e.preventDefault();
    }) as unknown as (e: PointerEvent) => void);
  }

  /**
   * One finger that began on a label, a pin or a glass card and then travels: it turns the house, like a finger on
   * free picture. Such a drag belonged to nobody before, and on a phone the browser took it for its own "back" swipe
   * – a small sideways move over a pin and the dashboard was back instead of the house turning (#1248). The
   * element's own click is left out once the finger has travelled.
   */
  private dragGuest(e: PointerEvent, g: { x0: number; y0: number; type: string; button: number }): void {
    if (this.grabbing || this.swiping || this.pointers.size || this.guests.size !== 1) return;
    // the mouse only drags while a button is held; a finger is always down
    if (g.type === "mouse" && e.buttons === 0) return;
    if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < GUEST_DRAG) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: g.button, type: g.type });
    this.flight = null;
    this.velocity = { theta: 0, phi: 0 };
    clearTimeout(this.holdTimer);
    this.held = false;
    this.down = null;
    this.guestPinchAt = performance.now();
    this.events.change();
  }

  /** Two fingers down, at least one of them a guest: the guests join the pinch. */
  private joinGuests(): void {
    if (!this.guests.size || this.grabbing || this.swiping) return;
    const waiting = [...this.guests].filter(([id]) => !this.pointers.has(id));
    if (!waiting.length || this.pointers.size + waiting.length < 2) return;
    for (const [id, g] of waiting) this.pointers.set(id, { x: g.x, y: g.y, button: 0, type: "touch" });
    this.flight = null;
    this.velocity = { theta: 0, phi: 0 };
    clearTimeout(this.holdTimer);
    this.held = false;
    this.down = null;
    this.pinch = this.pinchState();
    this.guestPinchAt = performance.now();
  }

  dispose(): void {
    this.unlistenSpace();
    clearTimeout(this.holdTimer);
    for (const [type, fn] of this.listeners) this.el.removeEventListener(type, fn);
    for (const [target, type, fn] of this.guestListeners) target.removeEventListener(type, fn, true);
  }

  /** A finger or the mouse holds the view, or a flight runs (an automatic orbit waits meanwhile). */
  get active(): boolean {
    return this.pointers.size > 0 || this.flight !== null;
  }

  /** Apply the view to the camera. Returns true while inertia or a flight is running. */
  update(now: number): boolean {
    let active = false;
    if (this.flight) {
      const { from, to, start, duration } = this.flight;
      const t = Math.min(1, (now - start) / duration);
      const k = ease(t);
      this.view.target.lerpVectors(from.target, to.target, k);
      this.view.radius = from.radius + (to.radius - from.radius) * k;
      this.view.theta = from.theta + (to.theta - from.theta) * k;
      this.view.phi = from.phi + (to.phi - from.phi) * k;
      if (t >= 1) this.flight = null;
      active = true;
    } else if (this.pointers.size === 0 && this.applySpaceMouse(now)) {
      active = true;
    } else if (this.pointers.size === 0 && (Math.abs(this.velocity.theta) > 1e-4 || Math.abs(this.velocity.phi) > 1e-4)) {
      this.view.theta += this.velocity.theta;
      this.view.phi = clamp(this.view.phi + this.velocity.phi, MIN_PHI, MAX_PHI);
      this.velocity.theta *= 0.9;
      this.velocity.phi *= 0.9;
      active = true;
    }
    const { target, radius, theta, phi } = this.view;
    this.camera.position.set(
      target.x + radius * Math.sin(phi) * Math.sin(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(target);
    return active;
  }

  /** Move the view by the SpaceMouse's deflection for the time since the last frame. True while the cap is moved. */
  private applySpaceMouse(now: number): boolean {
    if (!spaceMouse.moving) {
      this.spaceLast = 0;
      return false;
    }
    const dt = this.spaceLast ? Math.min(0.1, (now - this.spaceLast) / 1000) : 1 / 60;
    this.spaceLast = now;
    const a = spaceMouse.axes;
    this.velocity = { theta: 0, phi: 0 };
    if (!this.angleLock) {
      this.view.theta += a.rz * SPACE_TURN * dt;
      this.view.phi = clamp(this.view.phi - a.rx * SPACE_TILT * dt, MIN_PHI, MAX_PHI);
    }
    const h = this.el.clientHeight || 1;
    if (a.tx || a.ty) this.pan(-a.tx * SPACE_PAN * h * dt, a.ty * SPACE_PAN * h * dt);
    if (a.tz) this.zoom(Math.exp(a.tz * SPACE_ZOOM * dt));
    return true;
  }

  /** `saved`: a start view saved for the house, a floor or a room – its angle applies even under the 3D lock (#645). */
  flyTo(to: Partial<OrbitView>, duration = 700, saved = false): void {
    const from = { ...this.view, target: this.view.target.clone() };
    // take the short way round
    let theta = to.theta ?? from.theta;
    while (theta - from.theta > Math.PI) theta -= 2 * Math.PI;
    while (theta - from.theta < -Math.PI) theta += 2 * Math.PI;
    // locked: the flight moves and zooms, the angle stays
    const target = this.angleLock && !saved
      ? { target: (to.target ?? from.target).clone(), radius: to.radius ?? from.radius, theta: from.theta, phi: from.phi }
      : { target: (to.target ?? from.target).clone(), radius: to.radius ?? from.radius, theta, phi: to.phi ?? from.phi };
    this.velocity = { theta: 0, phi: 0 };
    if (duration <= 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.view = target;
      this.flight = null;
    } else {
      this.flight = { from, to: target, start: performance.now(), duration };
    }
    this.events.change();
  }

  get busy(): boolean {
    return this.flight !== null || this.pointers.size > 0;
  }

  private local(e: PointerEvent): [number, number] {
    const rect = this.el.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  private onDown(e: PointerEvent): void {
    this.el.setPointerCapture(e.pointerId);
    if (this.pointers.size === 0 && e.button === 0 && this.events.grab && this.events.grab(...this.local(e))) {
      this.grabbing = true;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, type: e.pointerType });
      this.flight = null;
      this.velocity = { theta: 0, phi: 0 };
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, type: e.pointerType });
    this.flight = null;
    this.velocity = { theta: 0, phi: 0 };
    clearTimeout(this.holdTimer);
    this.held = false;
    if (this.pointers.size === 1) {
      this.down = { x: e.clientX, y: e.clientY, time: performance.now(), moved: false };
      const rect = this.el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      this.holdTimer = setTimeout(() => {
        if (!this.down || this.down.moved || this.pointers.size !== 1) return;
        this.held = true;
        this.events.hold(x, y);
      }, HOLD_MS);
    } else {
      this.down = null;
      this.pinch = this.pinchState();
    }
    // a finger already resting on a label or a pin makes this a pinch
    this.joinGuests();
  }

  private onMove(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    if (this.grabbing) {
      if (this.events.drag) this.events.drag(...this.local(e));
      return;
    }
    if (stale(e, performance.now()) && !this.swiping) {
      // only the position is taken: the next fresh move continues from here
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size > 1) this.pinch = this.pinchState();
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (this.swiping) {
      this.events.swipeMove?.(e.clientY - this.swiping.startY);
      return;
    }
    if (this.down && !this.down.moved && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) {
      this.down.moved = true;
      clearTimeout(this.holdTimer);
      const rect = this.el.getBoundingClientRect();
      if (
        this.pointers.size === 1 &&
        p.button === 0 &&
        !e.shiftKey &&
        this.events.swipeStart?.(this.down.x - rect.left, this.down.y - rect.top, e.clientX - this.down.x, e.clientY - this.down.y)
      ) {
        this.swiping = { startY: this.down.y };
        this.velocity = { theta: 0, phi: 0 };
        this.events.swipeMove?.(e.clientY - this.down.y);
        return;
      }
    }
    if (this.pointers.size === 1) {
      if (this.down && !this.down.moved) {
        p.x = e.clientX;
        p.y = e.clientY;
        return;
      }
      const mouse = p.type === "mouse";
      if (mouse && !this.leftDragTurns && p.button === 0) {
        p.x = e.clientX;
        p.y = e.clientY;
        return;
      }
      const pan = this.angleLock || ((p.button === 1 || p.button === 2 || e.shiftKey) && (this.leftDragTurns || !mouse));
      if (pan) this.pan(dx, dy);
      else {
        const h = this.el.clientHeight || 1;
        const dTheta = (-dx / h) * 3.2;
        const dPhi = (-dy / h) * 2.4;
        this.view.theta += dTheta;
        this.view.phi = clamp(this.view.phi + dPhi, MIN_PHI, MAX_PHI);
        this.velocity = { theta: dTheta, phi: dPhi };
      }
      p.x = e.clientX;
      p.y = e.clientY;
    } else {
      p.x = e.clientX;
      p.y = e.clientY;
      const now = this.pinchState();
      if (this.pinch && now) {
        this.zoom(this.pinch.dist / Math.max(1, now.dist));
        this.pan(now.mid[0] - this.pinch.mid[0], now.mid[1] - this.pinch.mid[1]);
      }
      this.pinch = now;
    }
    this.events.change();
  }

  private onUp(e: PointerEvent): void {
    const button = this.pointers.get(e.pointerId)?.button;
    if (button === undefined) return;
    if (this.grabbing) {
      this.grabbing = false;
      this.pointers.delete(e.pointerId);
      this.events.drop?.();
      return;
    }
    this.pointers.delete(e.pointerId);
    if (this.swiping) {
      this.swiping = null;
      this.down = null;
      this.events.swipeEnd?.();
      return;
    }
    if (this.pointers.size < 2) this.pinch = null;
    clearTimeout(this.holdTimer);
    if (this.held) {
      this.held = false;
      this.down = null;
    } else if (this.down && !this.down.moved && e.type === "pointerup" && performance.now() - this.down.time < 400) {
      const rect = this.el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const now = performance.now();
      if (button === 2 && this.rightClickBack && this.events.back) {
        this.lastTap = 0;
        this.events.back();
      } else if (now - this.lastTap < 320) {
        this.lastTap = 0;
        this.events.doubleTap(x, y);
      } else {
        this.lastTap = now;
        this.events.tap(x, y);
      }
    }
    if (this.pointers.size === 0) this.down = null;
    this.events.change();
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (stale(e, performance.now())) return;
    // the 3Dconnexion driver turns the cap into wheel events as well: while the SpaceMouse reports, it moves the view itself
    if (spaceMouse.recent) return;
    this.flight = null;
    this.zoom(Math.exp(e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    this.events.change();
  }

  private zoom(factor: number): void {
    this.view.radius = clamp(this.view.radius * factor, this.minRadius, this.maxRadius);
  }

  private pan(dx: number, dy: number): void {
    const h = this.el.clientHeight || 1;
    const perPixel = (2 * this.view.radius * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    const right = new Vector3(Math.cos(this.view.theta), 0, -Math.sin(this.view.theta));
    const forward = new Vector3(-Math.sin(this.view.theta), 0, -Math.cos(this.view.theta));
    this.view.target.addScaledVector(right, -dx * perPixel);
    this.view.target.addScaledVector(forward, (dy * perPixel) / Math.max(0.35, Math.cos(this.view.phi)));
  }

  private pinchState(): { dist: number; mid: [number, number] } | null {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return null;
    const [a, b] = pts;
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: [(a.x + b.x) / 2, (a.y + b.y) / 2] };
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
