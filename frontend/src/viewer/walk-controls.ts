/**
 * The walk's controls, as one sets them in its ⚙ panel: which keys do what, what a click on a device in the sight does,
 * how fast the mouse turns the view. Kept per browser (a keyboard belongs to a device, not to the house).
 *
 * Keys are stored by their place on the keyboard (KeyboardEvent.code), as games do: W A S D stay where they are on a
 * German keyboard too, and Shift or Ctrl are the same key whatever the layout.
 */

export const WALK_ACTIONS = ["forward", "back", "left", "right", "turn_left", "turn_right", "sneak", "duck", "jump", "up", "down", "use"] as const;
export type WalkAction = (typeof WALK_ACTIONS)[number];

/** What a click on the lamp or device in the sight does: switch it, open its details (settings), or nothing. */
export const CLICK_ACTIONS = ["toggle", "details", "none"] as const;
export type ClickAction = (typeof CLICK_ACTIONS)[number];

export interface WalkControls {
  keys: Record<WalkAction, string[]>;
  click: ClickAction;
  rightClick: ClickAction;
  /** How fast the mouse turns the view (1 as before, 0.2 … 3). */
  sensitivity: number;
  /** Mouse up looks down (as some flight games). */
  invertY: boolean;
  /** A hand holding a remote at the bottom right, as the weapon in a shooter: it shows that clicks work devices. */
  hand: boolean;
}

/** At most this many keys per action. */
export const KEYS_PER_ACTION = 2;

export const DEFAULT_CONTROLS: WalkControls = {
  keys: {
    forward: ["KeyW", "ArrowUp"],
    back: ["KeyS", "ArrowDown"],
    left: ["KeyA"],
    right: ["KeyD"],
    turn_left: ["KeyQ", "ArrowLeft"],
    turn_right: ["KeyE", "ArrowRight"],
    // as in Counter-Strike: one runs anyway, Shift held walks slowly and quietly
    sneak: ["ShiftLeft", "ShiftRight"],
    // as in Counter-Strike; C as well, since Ctrl+W closes the browser's tab
    duck: ["ControlLeft", "KeyC"],
    jump: ["Space"],
    up: ["PageUp"],
    down: ["PageDown"],
    // open or shut the door in front (as "use" in a game; E turns)
    use: ["KeyF"],
  },
  click: "toggle",
  rightClick: "details",
  sensitivity: 1,
  invertY: false,
  hand: true,
};

export const CONTROLS_KEY = "neonplan3d.walk_controls";

const isCode = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z][A-Za-z0-9]{0,30}$/.test(v);

/** Controls from what was stored (anything unreadable or missing falls back to the defaults). */
export function parseControls(raw: unknown): WalkControls {
  const out: WalkControls = { ...DEFAULT_CONTROLS, keys: { ...DEFAULT_CONTROLS.keys } };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Partial<Record<keyof WalkControls, unknown>>;
  if (r.keys && typeof r.keys === "object") {
    for (const a of WALK_ACTIONS) {
      // before running became the normal pace, Shift ran: its keys now sneak
      const v = (r.keys as Record<string, unknown>)[a] ?? (a === "sneak" ? (r.keys as Record<string, unknown>).run : undefined);
      if (Array.isArray(v)) out.keys[a] = v.filter(isCode).slice(0, KEYS_PER_ACTION);
    }
  }
  if (CLICK_ACTIONS.includes(r.click as ClickAction)) out.click = r.click as ClickAction;
  if (CLICK_ACTIONS.includes(r.rightClick as ClickAction)) out.rightClick = r.rightClick as ClickAction;
  if (typeof r.sensitivity === "number" && Number.isFinite(r.sensitivity)) out.sensitivity = Math.min(3, Math.max(0.2, r.sensitivity));
  if (typeof r.invertY === "boolean") out.invertY = r.invertY;
  if (typeof r.hand === "boolean") out.hand = r.hand;
  return out;
}

export function loadControls(store: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): WalkControls {
  try {
    return parseControls(JSON.parse(store?.getItem(CONTROLS_KEY) ?? "null"));
  } catch {
    return parseControls(null);
  }
}

export function saveControls(c: WalkControls, store: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    store?.setItem(CONTROLS_KEY, JSON.stringify(c));
  } catch {
    // private mode or full: the controls hold for this walk only
  }
}

/** The action a key does (null: none, the page keeps it). */
export function actionOf(c: WalkControls, code: string): WalkAction | null {
  for (const a of WALK_ACTIONS) if (c.keys[a].includes(code)) return a;
  return null;
}

/**
 * Puts a key on an action, in the slot given (0 or 1); a key does one thing only, so it leaves any other action it was
 * on. Returns new controls.
 */
export function bindKey(c: WalkControls, action: WalkAction, slot: number, code: string): WalkControls {
  const keys = { ...c.keys };
  for (const a of WALK_ACTIONS) keys[a] = keys[a].filter((k) => k !== code);
  const list = [...keys[action]];
  if (slot < list.length) list[slot] = code;
  else list.push(code);
  keys[action] = list.slice(0, KEYS_PER_ACTION);
  return { ...c, keys };
}

/** Takes the key in a slot off its action. */
export function unbindKey(c: WalkControls, action: WalkAction, slot: number): WalkControls {
  return { ...c, keys: { ...c.keys, [action]: c.keys[action].filter((_, i) => i !== slot) } };
}

/** Keys the walk never takes: the browser's or the walk's own (Escape frees the mouse and ends the walk). */
export function reserved(code: string): boolean {
  return code === "Escape" || code === "Tab" || code === "F5" || code === "F11" || code === "F12" || code.startsWith("Meta") || code.startsWith("OS");
}

/** A key's name to show ("W", "Shift links", "↑"). */
export function keyLabel(code: string, de = true): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return (de ? "Ziffernblock " : "Numpad ") + code.slice(6);
  if (/^F\d{1,2}$/.test(code)) return code;
  const side = (s: string) => (s === "Left" ? (de ? " links" : " left") : s === "Right" ? (de ? " rechts" : " right") : "");
  const m = /^(Shift|Control|Alt)(Left|Right)?$/.exec(code);
  if (m) return (m[1] === "Control" ? (de ? "Strg" : "Ctrl") : m[1] === "Shift" ? (de ? "Umschalt" : "Shift") : "Alt") + side(m[2] ?? "");
  const named: Record<string, [string, string]> = {
    Space: ["Leertaste", "Space"],
    ArrowUp: ["↑", "↑"],
    ArrowDown: ["↓", "↓"],
    ArrowLeft: ["←", "←"],
    ArrowRight: ["→", "→"],
    PageUp: ["Bild↑", "Page up"],
    PageDown: ["Bild↓", "Page down"],
    Home: ["Pos1", "Home"],
    End: ["Ende", "End"],
    Insert: ["Einfg", "Insert"],
    Delete: ["Entf", "Delete"],
    Backspace: ["Rücktaste", "Backspace"],
    Enter: ["Eingabe", "Enter"],
    CapsLock: ["Feststell", "Caps lock"],
    Backquote: ["^", "`"],
    Minus: ["ß", "-"],
    Equal: ["´", "="],
    BracketLeft: ["Ü", "["],
    BracketRight: ["+", "]"],
    Semicolon: ["Ö", ";"],
    Quote: ["Ä", "'"],
    Backslash: ["#", "\\"],
    Comma: [",", ","],
    Period: [".", "."],
    Slash: ["-", "/"],
    IntlBackslash: ["<", "<"],
  };
  const n = named[code];
  return n ? n[de ? 0 : 1] : code;
}
