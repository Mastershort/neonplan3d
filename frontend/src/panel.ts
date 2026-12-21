// Sidebar page: 3D view and editor.

import { formatImperial, lengthUnit, parseLength } from "./units.ts";
import { css, html, LitElement, nothing, type PropertyValues } from "lit";
import { BuildingController, startView } from "./building-controller.ts";
import { countView, deviceClass } from "./diagnostics.ts";
import type { NowInput, NowTarget } from "./now.ts";
import type { NowMode } from "./components/now-list.ts";
import "./components/phone-shell.ts";
import type { Fp3dPhoneShell } from "./components/phone-shell.ts";
import type { NavMoreItem } from "./components/phone-nav.ts";
import { panelIsSheet } from "./phone.ts";
import { loadEditor } from "./load-editor.ts";
import "./components/plan-overview.ts";
import "./components/plan-picker.ts";
import { alertText, type Alert } from "./alerts.ts";
import { planLabel } from "./components/plan-picker.ts";
import { planSummary } from "./plan-summary.ts";
import { siteOwner } from "./site.ts";
import { OtherPlans } from "./plan-watch.ts";
import "./components/room-bar.ts";
import "./components/room-panel.ts";
import "./components/view3d.ts";
import { formatPower } from "./components/view3d.ts";
import { languageReady, loadLanguage, translate, type I18nKey } from "./i18n.ts";
import type { Building, StartView } from "./model.ts";
import { controls, tokens } from "./styles.ts";
import type { HomeAssistant } from "./types.ts";
import type { MarkerMode } from "./components/view3d.ts";
import type { HeatMode } from "./heatmap.ts";
import { styleOptions, isStyleChoice } from "./style-select.ts";
import { setCustomStyles } from "./looks.ts";
import { keepInRoom, snapToWall } from "./geometry/snap.ts";
import { furnitureName } from "./furniture-names.ts";
import { confirmEntities, defaultHeight, entityName, kindOf } from "./devices.ts";
import { canLift, ENERGY_DEVICES, zonesOf, type LampMount } from "./model.ts";
import { houseTool, isToMirror, mirrorChannel, mirrorId, type FromMirror, type MirrorView } from "./mirror.ts";
import { mountBase, packsVersion } from "./packs.ts";
import { hasFeature, labOn, registerUrl, released, shopUrl, UNRELEASED } from "./features.ts";
import { markTrialNote, seenTrialNotes, trialDate, trialNote, trialOffered, type Trial } from "./trial.ts";
import { mountLocateLab } from "./locate-lab.ts";
import { directorOnHere } from "./director.ts";
import { requestSpaceMouse, spaceMouse, spaceMouseSupported } from "./viewer/spacemouse.ts";
import { loadVoice, micProbeDone, screenName, voiceOnHere } from "./load-voice.ts";
import type { ClockPos } from "./card-config.ts";
import { getLicense, MAIN_PLAN, unseenOffers, unseenUpdates } from "./api.ts";
import { markPrintSeen, printDot, printSeen } from "./print.ts";
import { TimeTravel } from "./load-timetravel.ts";
import type { HistorySpec } from "./timetravel/types.ts";
import type { Feature } from "./features.ts";
import type { FloorStack, Quality, WallMode } from "./viewer/viewer3d.ts";

/** The corners of the clock, as arrows in the view menu (the full name is the button's title). */
const CLOCK_ARROW: Record<Exclude<ClockPos, "off">, string> = { tl: "↖", tr: "↗", bl: "↙", br: "↘" };

type Mode = "view" | "editor" | "extensions";

/** View preferences belong to the device (a wall tablet wants other settings than a desktop). */
const prefs = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`neonplan3d.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`neonplan3d.${key}`, value);
    } catch {
      // storage unavailable (private mode): the choice just is not remembered
    }
  },
};

export class Floorplan3dPanel extends LitElement {
  static properties = {
    hass: { attribute: false },
    narrow: { type: Boolean },
    route: { attribute: false },
    panel: { attribute: false },
    _mode: { state: true },
    _newOffers: { state: true },
    _printDot: { state: true },
    _readyPacks: { state: true },
    _shopConnected: { state: true },
    _trial: { state: true },
    _focusTrial: { state: true },
    _trialNote: { state: true },
    _giftLater: { state: true },
    _showOpen: { state: true },
    _editorReady: { state: true },
    _floorId: { state: true },
    _roomId: { state: true },
    _walking: { state: true },
    _overview: { state: true },
    _site: { state: true },
    _mirrorView: { state: true },
    _mirrorDoc: { state: true },
    _mirrorGone: { state: true },
    _wallMode: { state: true },
    _explode: { state: true },
    _keepRoof: { state: true },
    _plain: { state: true },
    _roomBar: { state: true },
    _quality: { state: true },
    _stats: { state: true },
    _space: { state: true },
    _markers: { state: true },
    _pinSize: { state: true },
    _heat: { state: true },
    _theme: { state: true },
    _zoomStyle: { state: true },
    _zoomLate: { state: true },
    _zoomScope: { state: true },
    _clock: { state: true },
    _furnish: { state: true },
    _selFurniture: { state: true },
    _selDevice: { state: true },
    _floorStack: { state: true },
    _roomNames: { state: true },
    _controlsRight: { state: true },
    _keepView: { state: true },
    _angleLock: { state: true },
    _trail: { state: true },
    _cameraWall: { state: true },
    _clean: { state: true },
    _phone: { state: true },
    _phoneAsk: { state: true },
    _nowMode: { state: true },
    _solo: { state: true },
    _navWrap: { state: true },
    _optsOpen: { state: true },
    _pinHover: { state: true },
    _accent: { state: true },
    _weather: { state: true },
    _director: { state: true },
    _micProbe: { state: true },
    _voiceHere: { state: true },
    _screen: { state: true },
  };

  declare hass: HomeAssistant;
  declare narrow: boolean;
  declare route: unknown;
  declare panel: unknown;
  private declare _mode: Mode;
  /** Shop offers not seen yet (a dot on the extensions tab). */
  private declare _newOffers: number;
  /** Supporters who have not opened the extensions page since NeonPlan Print came: a "new" dot on its tab. */
  private declare _printDot: boolean;
  /** Bought packs waiting here: updates and packs not installed yet (a gift such as a fun pack too). */
  private declare _readyPacks: number;
  /** Whether this installation is connected to the shop (null until known). */
  private declare _shopConnected: boolean | null;
  /** The free trial of all extensions as the shop last told it (null without a key or before it is known). */
  private declare _trial: Trial | null;
  /** A locked Pro feature led to the extensions page with the trial on offer: when (the page shows its card first). */
  private declare _focusTrial: number;
  /** The one-time note before or after the end of the trial shown on this visit (see trial.ts). */
  private declare _trialNote: "ending" | "ended" | null;
  /** "Later" on the gift notice: gone for this visit. */
  private declare _giftLater: boolean;
  /** The view's "Show" menu (walls, floors, heat map, names, trail, cameras, weather) is open. */
  private declare _showOpen: boolean;
  private offersChecked = false;
  /** The editor bundle is loaded (it is fetched the first time the editor opens). */
  private declare _editorReady: boolean;
  private declare _floorId: string | null;
  private declare _roomId: string | null;
  /** One walks through the house: the room panel steps aside. */
  private declare _walking: boolean;
  /** "All floor plans" is open. */
  private declare _overview: boolean;
  /** The property: every building standing on it in one 3D view (read only). */
  private declare _site: boolean;
  /** The other floor plans, read only: for the overview, their warnings and the property. */
  private readonly watch = new OtherPlans(this);
  /** The warnings of the other plans, worked out at most every two seconds (old tablets). */
  private otherAlerts: { at: number; list: { plan: string; alert: Alert }[] } = { at: 0, list: [] };
  /** A room to open once a plan switched to has loaded (a warning's "show"). */
  private pendingRoom: { plan: string; floorId: string | null; roomId: string | null } | null = null;
  private declare _wallMode: WallMode;
  private declare _explode: boolean;
  private declare _keepRoof: boolean;
  /** The plain floor plan without furniture, remembered on this device. */
  private declare _plain: boolean;
  /** The room bar at the bottom: off, the rooms, or the favourites and the rooms – remembered on this device. */
  private declare _roomBar: "off" | "rooms" | "all";
  private declare _quality: Quality;
  /** Performance display (per device; also switched on by ?fp3d_stats in the URL). */
  private declare _stats: boolean;
  /** A SpaceMouse is connected (WebHID). */
  private declare _space: boolean;
  private declare _markers: MarkerMode;
  /** How large the device symbols are (this device). */
  private declare _pinSize: "small" | "normal" | "large";
  private declare _heat: HeatMode;
  /** The style of this device: a style, "auto" (Day/Neon by the sun) or "house" (the house's plan). */
  private declare _theme: string;
  /** Zoom style (test): the style the house turns into when zoomed in (empty: off). */
  private declare _zoomStyle: string;
  /** How late it sets in, 0 (early) … 100 (late). */
  private declare _zoomLate: number;
  /** Only the room zoomed into turns ("room") or all rooms ("all"). */
  private declare _zoomScope: string;
  private declare _clock: ClockPos;
  private declare _furnish: boolean;
  private declare _selFurniture: string | null;
  private declare _selDevice: string | null;
  /** Floors below an opened floor, and whether room names show (both kept per device). */
  private declare _floorStack: FloorStack;
  private declare _roomNames: boolean;
  private declare _controlsRight: boolean;
  private declare _keepView: boolean;
  /** 3D lock on this device: the angle stays fixed. */
  private declare _angleLock: boolean;
  /** Motion trail of the last half hour in 3D. */
  private declare _trail: boolean;
  private declare _cameraWall: boolean;
  /** Clean view (the eye): only the stage, remembered on this device. */
  private declare _clean: boolean;
  /** The phone view "What is going on?": chosen per device; a phone is asked once whether to try it. */
  private declare _phone: boolean;
  private declare _phoneAsk: boolean;
  /** bar: one line under the house; page: the whole list; check: the house check steps through the house. */
  private declare _nowMode: NowMode;
  /** A room jumped into stands alone, without the rest of the house (per device). */
  private declare _solo: boolean;
  /** A link asked for the list (?view=now), also on a device that has not switched the phone view on. */
  private nowLinked = false;
  /** … and the list still has to be opened for it (once the shell is there). */
  private nowLinkOpen = false;
  /** ?room= / ?show= from a notification: opened once the plan is there. */
  private pendingLink: { room: string | null; show: string | null } | null = null;
  /** The floor and room bar wraps onto several lines instead of scrolling sideways (remembered on this device). */
  private declare _navWrap: boolean;
  /** Phones: the view options (quality, look, markers, FPS) folded behind ⚙ (#131). */
  private declare _optsOpen: boolean;
  /** The pointer is on 📌: the 3D view marks the point it turns about, the middle of a saved start view (#733). */
  private declare _pinHover: boolean;
  /** Accent colour of the user's choice ("#rrggbb"), null for the stock cyan; remembered on this device. */
  private declare _accent: string | null;
  /** Weather outside the house in 3D. */
  private declare _weather: boolean;
  /** Kamera-Cockpit: the live director works on this device (its own switch, default off). */
  private declare _director: boolean;
  /** The microphone probe opened from the editor (the live director's section). */
  private declare _micProbe: boolean;
  /** Voice control (the microphone button) on this device. */
  private declare _voiceHere: boolean;
  private declare _screen: string;

  private readonly data = new BuildingController(this);
  /** "3D in its own window" (?mirror=<id>): this panel only shows the 3D view of the editor in another window. */
  private readonly mirrorKey = typeof location === "undefined" ? null : mirrorId(location.search);
  private mirrorCh: BroadcastChannel | null = null;
  /** What the editor shows (null until it answered), and its draft. */
  private declare _mirrorView: MirrorView | null;
  private declare _mirrorDoc: Building | null;
  /** The editor closed or left: the window keeps the last picture. */
  private declare _mirrorGone: boolean;
  /** The last thing chosen here: when the editor echoes it, the camera stays (it is already looking). */
  private locateLab: (() => void) | null = null;
  /** Time travel (Pro): the last 24 hours replayed, read-only. */
  private readonly tt = new TimeTravel(this);
  /** A ?tt= link was looked at (it starts the time travel once). */
  private ttLinked = false;


  constructor() {
    super();
    this.narrow = false;
    this._mode = "view";
    this._newOffers = 0;
    this._printDot = false;
    this._readyPacks = 0;
    this._shopConnected = null;
    this._trial = null;
    this._focusTrial = 0;
    this._trialNote = null;
    this._giftLater = false;
    this._showOpen = false;
    this._editorReady = !!customElements.get("fp3d-editor");
    this._floorId = null;
    this._roomId = null;
    this._walking = false;
    this._overview = false;
    // the floor plan or the property: from a link (?plan=), else what this device showed last (#1447)
    const start = startView(new URLSearchParams(location.search).get("plan"), prefs.get("plan"));
    this._site = start.site;
    void this.data.switchPlan(start.plan);
    // the wall view stays as it was last set on this device (#309)
    this._wallMode = prefs.get("walls") === "cut" ? "cut" : "auto";
    this._explode = prefs.get("explode") !== "0";
    this._keepRoof = prefs.get("roof") === "1";
    this._plain = prefs.get("plain") === "1";
    const bar = prefs.get("roombar");
    this._roomBar = bar === "rooms" || bar === "all" ? bar : "off";
    const quality = prefs.get("quality");
    this._quality = quality === "low" || quality === "high" ? quality : "auto";
    this._stats = prefs.get("stats") === "1" || new URLSearchParams(location.search).has("fp3d_stats");
    const markers = prefs.get("markers");
    this._markers = markers === "none" || markers === "all" || markers === "room" ? markers : "important";
    const pinSize = prefs.get("pinSize");
    this._pinSize = pinSize === "small" || pinSize === "large" ? pinSize : "normal";
    const heat = prefs.get("heat");
    this._heat = heat === "temperature" || heat === "humidity" || heat === "co2" || heat === "values" ? heat : "none";
    const theme = prefs.get("theme");
    this._theme = isStyleChoice(theme) ? theme : "neon";
    this._zoomStyle = prefs.get("zoom_style") ?? "";
    const late = Number(prefs.get("zoom_late"));
    this._zoomLate = Number.isFinite(late) && prefs.get("zoom_late") !== null ? Math.min(100, Math.max(0, late)) : 50;
    this._zoomScope = prefs.get("zoom_scope") === "room" ? "room" : "all";
    const clock = prefs.get("clock");
    this._clock = clock === "tl" || clock === "tr" || clock === "bl" || clock === "br" ? clock : "off";
    const accent = prefs.get("accent");
    this._accent = accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent : null;
    this._furnish = false;
    this._selFurniture = null;
    this._selDevice = null;
    const stack = prefs.get("floor_stack");
    this._floorStack = stack === "stacked" || stack === "single" ? stack : "dim";
    this._roomNames = prefs.get("room_names") !== "0";
    this._controlsRight = prefs.get("controls") === "right";
    this._keepView = prefs.get("keep_view") === "1";
    this._angleLock = prefs.get("angle_lock") === "1";
    this._trail = prefs.get("trail") === "1";
    this._cameraWall = false;
    this._clean = prefs.get("clean") === "1";
    this._phone = prefs.get("phone") === "1";
    this._nowMode = "bar";
    this._solo = prefs.get("phone_solo") === "1";
    // links from a notification: ?view=now opens the list, ?room=<name or id> a room, ?show=<entity> flies to a device
    const link = new URLSearchParams(location.search);
    if (link.get("view") === "now") {
      this.nowLinked = true;
      this.nowLinkOpen = true;
    }
    if (link.get("room") || link.get("show")) this.pendingLink = { room: link.get("room"), show: link.get("show") };
    // nothing changes by itself: a phone that has not chosen yet gets one question
    this._phoneAsk = prefs.get("phone") === null && deviceClass(navigator.userAgent, Math.min(screen.width, screen.height), navigator.maxTouchPoints) === "phone";
    this._navWrap = prefs.get("nav_wrap") === "1";
    this._optsOpen = false;
    this._pinHover = false;
    this._weather = prefs.get("weather") !== "0";
    this._director = directorOnHere();
    this._micProbe = false;
    this._voiceHere = voiceOnHere();
    this._screen = screenName();
    this._mirrorView = null;
    this._mirrorDoc = null;
    this._mirrorGone = false;
  }

  private t(key: I18nKey, vars?: Record<string, string | number>): string {
    return translate(this.hass, key, vars);
  }

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has("hass") && this.hass) {
      this.data.setHass(this.hass);
      this.tt.session?.setLive(this.hass);
    }
    // a language beyond German and English: its texts are fetched first, then everything renders
    if (changed.has("hass") && this.hass && !languageReady(this.hass.language)) void loadLanguage(this.hass.language).then(() => this.requestUpdate());
    const b = this.data.building;
    if (b && this._floorId && !b.floors.some((f) => f.id === this._floorId)) {
      this._floorId = null;
      this._roomId = null;
    }
  }

  private get isAdmin(): boolean {
    return this.hass?.user?.is_admin ?? false;
  }

  private setMode(mode: Mode): void {
    if (mode === this._mode) return;
    this.tt.stop();
    if (mode === "view") void this.data.flush();
    this._mode = mode;
    if (mode === "extensions") this.printOpened();
    countView(mode);
  }

  private onRoomTap(e: CustomEvent<{ floorId: string; roomId: string | null }>): void {
    const { floorId, roomId } = e.detail;
    // the property: a tap on a building's room flies into its plan, there into the room
    if (this._site) {
      if (!roomId) return;
      const owner = siteOwner(roomId, MAIN_PLAN);
      this.pendingRoom = { plan: owner.plan, floorId: null, roomId: owner.id };
      this._site = false;
      prefs.set("plan", owner.plan);
      if (owner.plan === this.data.planId) this.requestUpdate();
      else this.pickPlan(owner.plan);
      return;
    }
    // in the house view (or on another floor) a tap first opens the whole floor; rooms come next
    if ((this.data.building?.floors.length ?? 0) > 1 && floorId && this._floorId !== floorId) {
      this._floorId = floorId;
      this._roomId = null;
      return;
    }
    if (!roomId) return;
    this._roomId = roomId === this._roomId ? null : roomId;
  }

  private setWallMode(mode: WallMode): void {
    this._wallMode = mode;
    prefs.set("walls", mode);
  }

  private setRoomBar(v: "off" | "rooms" | "all"): void {
    this._roomBar = v;
    prefs.set("roombar", v);
  }

  private setPlain(on: boolean): void {
    this._plain = on;
    prefs.set("plain", on ? "1" : "0");
  }

  private setKeepRoof(on: boolean): void {
    this._keepRoof = on;
    prefs.set("roof", on ? "1" : "0");
  }

  private setExplode(explode: boolean): void {
    this._explode = explode;
    prefs.set("explode", explode ? "1" : "0");
  }

  /** ?room= / ?show= (a notification's link): into the room, or to the device, once the plan and the view are there. */
  private followLink(): void {
    const link = this.pendingLink;
    const b = this.data.building;
    if (!link || !b || !this.view3d()) return;
    this.pendingLink = null;
    if (link.room) {
      const want = link.room.trim().toLowerCase();
      for (const floor of b.floors) {
        const room = zonesOf(floor).find((r) => r.id === link.room || r.name.trim().toLowerCase() === want);
        if (!room) continue;
        this._floorId = floor.id;
        this._roomId = room.id;
        break;
      }
    }
    // the device's place is known once the view has gone through its devices
    if (link.show) setTimeout(() => this.view3d()?.showNow({ entity: link.show }), 1200);
  }

  /** The phone view is on (chosen on this device, or asked for by a link). */
  private get phoneOn(): boolean {
    return this._phone || this.nowLinked;
  }

  private phoneShell(): Fp3dPhoneShell | null {
    return this.renderRoot.querySelector("fp3d-phone-shell") as Fp3dPhoneShell | null;
  }

  /** The panel's own entries under More: the show menu, time travel, Home Assistant's menu, the phone view's switch. */
  private phoneExtras(): NavMoreItem[] {
    // the phone has no header with the plan picker: the plans and the property are chosen here (#1447)
    const plans = this.data.plans.length > 1 ? this.data.plans : [];
    const site = plans.some((p) => p.site?.on);
    return [
      ...plans.map((p) => ({ id: `plan:${p.id}`, icon: "▦", label: planLabel(this.hass, plans, p.id), pressed: !this._site && p.id === this.data.planId })),
      ...(site ? [{ id: "site", icon: "⌂", label: this.t("plan_site"), pressed: this._site }] : []),
      { id: "show", icon: "👁", label: this.t("show_menu") },
      { id: "tt", icon: "⏪", label: this.t("tt_chip") },
      { id: "menu", icon: "☰", label: "Home Assistant" },
      { id: "off", icon: "📱", label: this.t("nav_off") },
    ];
  }

  private phoneMore(id: string): void {
    if (id.startsWith("plan:")) this.pickPlan(id.slice(5));
    else if (id === "site") this.showSite();
    else if (id === "show") this._showOpen = true;
    else if (id === "tt") this.toggleTimeTravel();
    else if (id === "menu") this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }));
    else if (id === "off") this.setPhone(false);
  }

  private setPhone(on: boolean): void {
    this._phone = on;
    this._phoneAsk = false;
    if (!on) this.nowLinked = false;
    prefs.set("phone", on ? "1" : "0");
  }

  private setQuality(quality: Quality): void {
    this._quality = quality;
    prefs.set("quality", quality);
  }

  /** Change one furniture item of the building (furnishing in 3D) and save. */
  private editFurniture(id: string, change: (f: Building["floors"][number]["furniture"][number], floor: Building["floors"][number]) => void): void {
    const b = this.data.building;
    if (!b) return;
    const next = structuredClone(b);
    for (const floor of next.floors) {
      const f = floor.furniture.find((m) => m.id === id);
      if (f) change(f, floor);
    }
    this.data.edit(next);
  }

  /** Change one placed device (furnishing in 3D) and save. */
  private editDevice(entityId: string, change: (p: Building["floors"][number]["placements"][number], floor: Building["floors"][number]) => void): void {
    const b = this.data.building;
    if (!b) return;
    const next = structuredClone(b);
    for (const floor of next.floors) {
      const p = floor.placements.find((x) => x.entity_id === entityId);
      if (p) change(p, floor);
    }
    this.data.edit(next);
  }

  private moveDevice(e: CustomEvent<{ id: string; x: number; z: number }>): void {
    const { id, x, z } = e.detail;
    // a device stays in its room (no dragging through walls)
    this.editDevice(id, (p, floor) => {
      const [nx, nz] = keepInRoom(floor, p.x, p.z, x, z);
      Object.assign(p, { x: nx, z: nz });
    });
  }

  /** Cameras turn in finer steps than lamps (their wedge shows where they look). */
  private turnStep(): number {
    return kindOf(this._selDevice ?? "") === "camera" ? 15 : 45;
  }

  private turnDevice(delta: number): void {
    if (!this._selDevice) return;
    this.editDevice(this._selDevice, (p) => (p.rotation = ((((p.rotation ?? 0) + delta) % 360) + 360) % 360));
  }

  private deleteDevice(): void {
    const id = this._selDevice;
    const b = this.data.building;
    if (!id || !b) return;
    const next = structuredClone(b);
    for (const floor of next.floors) floor.placements = floor.placements.filter((p) => p.entity_id !== id);
    this.data.edit(next);
    this._selDevice = null;
  }

  /** Height and, for lights, the mount of the selected device, editable in the furnish bar. */
  private renderDeviceFields(id: string) {
    const b = this.data.building;
    const floor = b?.floors.find((fl) => fl.placements.some((p) => p.entity_id === id));
    const p = floor?.placements.find((x) => x.entity_id === id);
    if (!floor || !p) return nothing;
    const kind = kindOf(id);
    const light = kind === "light";
    const camera = kind === "camera";
    const dome = p.mount === "ceiling";
    const auto = kind ? defaultHeight(kind, floor.height, light || camera ? (p.mount ?? (camera ? "wall" : "ceiling")) : null) : 1;
    const numField = (label: string, value: number, step: number, min: number, max: number, set: (v: number) => void) =>
      html`<label class="fp3d-size" title=${label}
        >${label}
        <input
          type="number"
          inputmode="decimal"
          step=${step}
          min=${min}
          max=${max}
          .value=${String(Math.round(value * 100) / 100)}
          @change=${(e: Event) => {
            const v = parseFloat((e.target as HTMLInputElement).value.replace(",", "."));
            if (Number.isFinite(v)) set(Math.min(max, Math.max(min, v)));
          }}
        />
      </label>`;
    return html`${light
        ? html`<select class="fp3d-size-select" title=${this.t("lamp_mount")} @change=${(e: Event) => this.editDevice(id, (d) => Object.assign(d, { mount: (e.target as HTMLSelectElement).value as LampMount, y: null }))}>
            ${(["ceiling", "floor", "table", "wall"] as const).map((m) => html`<option value=${m} ?selected=${m === (p.mount ?? "ceiling")}>${this.t(`lamp_${m}`)}</option>`)}
          </select>`
        : nothing}
      ${camera
        ? html`<select class="fp3d-size-select" title=${this.t("camera_mount")} @change=${(e: Event) => this.editDevice(id, (d) => Object.assign(d, { mount: (e.target as HTMLSelectElement).value as LampMount, y: null }))}>
              <option value="wall" ?selected=${!dome}>${this.t("camera_mount_wall")}</option>
              <option value="ceiling" ?selected=${dome}>${this.t("camera_mount_ceiling")}</option>
            </select>
            ${numField(this.t("camera_fov_short"), p.fov ?? (dome ? 360 : 90), 5, 10, 360, (v) => this.editDevice(id, (d) => (d.fov = v)))}
            ${numField(this.t("camera_reach_short"), p.reach ?? (dome ? 3 : 4.5), 0.5, 0.5, 50, (v) => this.editDevice(id, (d) => (d.reach = v)))}
            ${numField(this.t("camera_tilt_short"), p.tilt ?? (dome ? 65 : 20), 5, 0, 90, (v) => this.editDevice(id, (d) => (d.tilt = v)))}`
        : nothing}
      <label class="fp3d-size" title=${this.t("marker_height")}
        >${this.t("size_short_h")}
        <input
          type="number"
          inputmode="decimal"
          step="0.05"
          min="0"
          .value=${String(Math.round((p.y ?? auto) * 100) / 100)}
          @change=${(e: Event) => {
            const v = parseFloat((e.target as HTMLInputElement).value.replace(",", "."));
            if (Number.isFinite(v) && v >= 0) this.editDevice(id, (d) => (d.y = Math.round(v * 1000) / 1000));
          }}
        />
      </label>
      ${p.y !== null ? html`<button class="fp3d-chip" @click=${() => this.editDevice(id, (d) => (d.y = null))}>${this.t("height_auto")}</button>` : nothing}`;
  }

  private furnitureName(id: string): string {
    const f = this.data.building?.floors.flatMap((fl) => fl.furniture).find((m) => m.id === id);
    return f ? furnitureName(this.hass, f.type) : "";
  }

  private moveFurniture(e: CustomEvent<{ id: string; x: number; z: number }>): void {
    const { id, x, z } = e.detail;
    const wall = this.data.building?.settings.wall_interior ?? 0.12;
    this.editFurniture(id, (f, floor) => {
      // the item stays in its room (no dragging through walls) …
      const [nx, nz] = keepInRoom(floor, f.x, f.z, x, z);
      Object.assign(f, { x: nx, z: nz });
      // … and near a wall it turns its back to it and sits flush, as in the editor
      const snap = snapToWall(floor, f, wall);
      if (snap) Object.assign(f, snap);
    });
  }

  /** Width, depth and height of the selected item, editable in the furnish bar. */
  private renderSizeFields(id: string) {
    const f = this.data.building?.floors.flatMap((fl) => fl.furniture).find((m) => m.id === id);
    if (!f) return nothing;
    // feet and inches where the plan or Home Assistant says so (#117)
    const imperial = lengthUnit(this.hass, this.data.building?.settings.units) === "imperial";
    const show = (v: number) => (imperial ? formatImperial(v) : String(Math.round(v * 100) / 100));
    const read = (text: string) => (imperial ? parseLength(text, "imperial") : parseFloat(text.replace(",", ".")));
    const field = (key: "w" | "d" | "h", label: string) => html`<label class="fp3d-size" title=${this.t(`size_${key}` as I18nKey)}
      >${label}
      <input
        type=${imperial ? "text" : "number"}
        inputmode="decimal"
        step="0.05"
        min="0.05"
        .value=${show(f[key])}
        @change=${(e: Event) => {
          const v = read((e.target as HTMLInputElement).value) ?? NaN;
          if (Number.isFinite(v) && v > 0) this.editFurniture(id, (m) => (m[key] = Math.round(v * 1000) / 1000));
        }}
    /></label>`;
    const floor = this.data.building?.floors.find((fl) => fl.furniture.some((m) => m.id === id));
    return html`${field("w", this.t("size_short_w"))}${field("d", this.t("size_short_d"))}${field("h", this.t("size_short_h"))}
    ${floor && canLift(f)
      ? html`<label class="fp3d-size" title=${this.t("mount_height")}
            >↕
            <input
              type=${imperial ? "text" : "number"}
              inputmode="decimal"
              step="0.05"
              min="0"
              .value=${show(f.mount_y ?? mountBase(floor, f))}
              @change=${(e: Event) => {
                const v = read((e.target as HTMLInputElement).value) ?? NaN;
                if (Number.isFinite(v) && v >= 0) this.editFurniture(id, (m) => (m.mount_y = Math.round(v * 1000) / 1000));
              }}
          /></label>
          ${f.mount_y != null ? html`<button class="fp3d-chip" @click=${() => this.editFurniture(id, (m) => (m.mount_y = null))}>${this.t("height_auto")}</button>` : nothing}`
      : nothing}`;
  }

  private turnFurniture(delta: number): void {
    if (!this._selFurniture) return;
    this.editFurniture(this._selFurniture, (f) => (f.rotation = (((f.rotation + delta) % 360) + 360) % 360));
  }

  private deleteFurniture(): void {
    const id = this._selFurniture;
    const b = this.data.building;
    if (!id || !b) return;
    const next = structuredClone(b);
    for (const floor of next.floors) floor.furniture = floor.furniture.filter((m) => m.id !== id);
    this.data.edit(next);
    this._selFurniture = null;
  }

  /** The view as it stands now becomes the start view of the house (null: back to the default); saved in the plan. */
  private rememberStartView(reset = false): void {
    const b = this.data.building;
    if (!b) return;
    const view = reset ? null : this.view3d()?.currentView();
    if (!reset && !view) return;
    this.data.edit({ ...b, settings: { ...b.settings, start_view: view ?? null } });
  }

  /**
   * To the editor with a topic of ⚙ Settings open: the extensions page's fun packs button, the dashboard card dialog's
   * link to a card template (the editor may still be loading).
   */
  private openFunSettings(topic: "fun" | "cards" | "plans" = "fun", template: string | null = null): void {
    this.setMode("editor");
    let tries = 0;
    const open = () => {
      const ed = this.renderRoot.querySelector("fp3d-editor") as (HTMLElement & { openSettings?(topic: "fun" | "cards" | "plans", template?: string | null): void }) | null;
      if (ed?.openSettings) ed.openSettings(topic, template);
      else if (tries++ < 60) setTimeout(open, 100);
    };
    void this.updateComplete.then(open);
  }

  /** The property as one building (null until every plan on it is loaded). */
  private siteBuilding(): Building | null {
    return this.watch.site(this.data);
  }

  /** To the property view: the buildings together, from above. */
  private showSite(): void {
    if (this.tt.active) this.tt.stop();
    this._site = true;
    // remembered like a plan: the panel opens on the property again
    prefs.set("plan", "site");
    this._floorId = null;
    this._roomId = null;
    this._mode = "view";
  }

  /** Every plan's building: the one shown from the controller, the others as watched. */
  private planBuildings(): Map<string, Building> {
    return this.watch.all(this.data);
  }

  /** The warnings of the plans not shown (recomputed at most every two seconds). */
  private alertsElsewhere(): { plan: string; alert: Alert }[] {
    if (!this.hass || this.data.plans.length < 2) return [];
    const now = Date.now();
    if (now - this.otherAlerts.at < 2000) return this.otherAlerts.list;
    const list: { plan: string; alert: Alert }[] = [];
    for (const [plan, b] of this.watch.others) if (plan !== this.data.planId) for (const alert of planSummary(this.hass, b).alerts) list.push({ plan, alert });
    this.otherAlerts = { at: now, list };
    return list;
  }

  private alertCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const { plan } of this.alertsElsewhere()) counts.set(plan, (counts.get(plan) ?? 0) + 1);
    return counts;
  }

  /** Show another floor plan: its edits are saved first, the view starts in its house view. */
  private pickPlan(plan: string): void {
    if (this._site) {
      this._site = false;
      this._floorId = null;
      this._roomId = null;
      prefs.set("plan", plan);
    }
    if (plan === this.data.planId) return;
    if (this.tt.active) this.tt.stop();
    prefs.set("plan", plan);
    this._floorId = null;
    this._roomId = null;
    void this.data.switchPlan(plan);
  }

  /** A warning of another plan: to that plan, into the room concerned. */
  private showElsewhere(plan: string, alert: Alert): void {
    this.pendingRoom = { plan, floorId: alert.floorId, roomId: alert.roomId };
    this.pickPlan(plan);
  }

  /**
   * A module's window for the open room (an announcement into it). Where the room panel is a sheet at the bottom it
   * would cover that window, so it gives way; the window keeps its room.
   */
  private openSheet(id: string): void {
    if (!this._roomId) return;
    this.view3d()?.openRoomSheet(this._roomId, id);
    const box = this.getBoundingClientRect();
    if (panelIsSheet(box.width, box.height)) this._roomId = null;
  }

  private view3d() {
    return this.renderRoot.querySelector("fp3d-view3d") as (HTMLElement & { resetView(): void; lookThrough(entityId: string): void; historyEntities(): HistorySpec; proHint(f: Feature): void; currentView(): StartView | null; roomSheets(roomId: string): { id: string; icon: string; title: string }[]; openRoomSheet(roomId: string, id: string): void; walkHere(): void; nowInput(): NowInput | null; showNow(target: NowTarget): void }) | null;
  }

  /** Time travel on or off; without the Pro add-on its hint shows. `at`: a start moment from a link. */
  private toggleTimeTravel(at: string | null = null): void {
    if (this.tt.active) {
      this.tt.stop();
      return;
    }
    const view = this.view3d();
    const b = this.data.building;
    if (!view || !b || !this.hass) return;
    if (!hasFeature("time_travel")) {
      view.proHint("time_travel");
      return;
    }
    this._furnish = false;
    this._cameraWall = false;
    this.tt.start({ live: this.hass, building: b, spec: view.historyEntities(), quality: this._quality, at, t: (k, vars) => translate(this.hass, k as I18nKey, vars) });
  }

  protected updated(): void {
    if (this.data.plans.length > 1) this.watch.watch(this.hass, this.data);
    this.followLink();
    if (this.nowLinkOpen && this.phoneShell()) {
      this.nowLinkOpen = false;
      this.phoneShell()!.openList();
    }
    // a warning's plan has loaded: into its room
    const pending = this.pendingRoom;
    if (pending && this.data.planId === pending.plan && this.data.building) {
      this.pendingRoom = null;
      this._floorId = pending.floorId ?? this.data.building.floors.find((f) => zonesOf(f).some((r) => r.id === pending.roomId))?.id ?? null;
      this._roomId = pending.roomId;
    }
    // lab: the locating recorder box for admins (feasibility test, not a feature yet)
    if (!this.locateLab && this.hass?.user?.is_admin && this.data.building && labOn()) {
      this.locateLab = mountLocateLab(() => ({ hass: this.hass, building: this.data.building }));
    }
    if (this.pendingTemplate !== null && this.hass?.user && this.data.building) {
      const template = this.pendingTemplate;
      this.pendingTemplate = null;
      if (this.hass.user.is_admin) this.openFunSettings("cards", template || null);
    }
    // a link with ?tt=07:42 or ?tt=-3h opens the time travel there, once the plan and the packs are loaded
    if (this.ttLinked || !this.data.building || !packsVersion() || this._mode !== "view" || !this.view3d()) return;
    this.ttLinked = true;
    const at = new URLSearchParams(location.search).get("tt");
    if (at !== null && hasFeature("time_travel")) this.toggleTimeTravel(at);
  }

  private back(): void {
    if (this._roomId) this._roomId = null;
    else if (this._floorId && (this.data.building?.floors.length ?? 0) > 1) this._floorId = null;
    else this.view3d()?.resetView();
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || this._mode !== "view") return;
    // Esc first leaves the time travel, then goes up a level
    if (this.tt.active) this.tt.stop();
    else this.back();
  };

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("keydown", this.onKey);
    // a SpaceMouse allowed before is handed over by the browser on its own; the button shows it once it is open
    if (spaceMouseSupported()) {
      spaceMouse.start();
      setTimeout(() => (this._space = spaceMouse.connected), 1500);
    }
    if (this.mirrorKey && !this.mirrorCh) {
      this.mirrorCh = mirrorChannel(this.mirrorKey);
      if (this.mirrorCh) {
        this.mirrorCh.onmessage = (e: MessageEvent) => this.onMirrorMessage(e.data);
        this.toEditor({ type: "hello" });
        window.addEventListener("pagehide", this.mirrorLeave);
      }
    }
    // the card's Pro hint links here ("?tab=extensions")
    const query = new URLSearchParams(location.search);
    if (query.get("tab") === "extensions") this._mode = "extensions";
    // the card dialog's "edit in NeonPlan": the template opens in the editor's settings (admins only, once hass is there)
    if (query.get("settings") === "cards") this.pendingTemplate = query.get("template") ?? "";
  }

  /** A card template to open once the panel knows the user (from a link, see connectedCallback). */
  private pendingTemplate: string | null = null;

  /** Once per page: are there shop offers the admin has not seen yet? (Only with a shop key.) */
  private checkOffers(): void {
    if (this.offersChecked || !this.hass?.user?.is_admin) return;
    this.offersChecked = true;
    getLicense(this.hass)
      .then((lic) => {
        this._shopConnected = !!lic.active;
        this.takeTrial(lic.active ? (lic.trial ?? null) : null);
        // "3 new" (shop offers) only for customers who bought something: a free user is not nudged on the tab, the
        // offers still wait under Extensions (fun packs and taster packs are gifts, not purchases)
        const bought = (lic.packs ?? []).some((p) => !/^(mastershort\.)?fun_|_sample$/.test(p.id));
        this._newOffers = lic.active && bought ? unseenOffers(lic.offers ?? []).length : 0;
        this._printDot = printDot(!!(lic.active && lic.supporter), printSeen());
        if (this._mode === "extensions") this.printOpened();
        this._readyPacks = lic.active ? unseenUpdates(lic.updates ?? []).length + (lic.packs ?? []).filter((p) => p.installed === null).length : 0;
      })
      .catch(() => undefined);
  }

  /**
   * The trial as the shop told it: locked Pro features offer it while it may start; a note shows once in the last two
   * days and once after the end (remembered per trial in this browser, see trial.ts).
   */
  private takeTrial(trial: Trial | null): void {
    this._trial = trial;
    const note = trialNote(trial, Date.now(), seenTrialNotes());
    if (!note) return;
    markTrialNote(note.key);
    this._trialNote = note.kind;
  }

  /** The way from a locked Pro feature: the extensions page, with the trial's card first while it is on offer. */
  private openExtensions(e: Event): void {
    if ((e as CustomEvent).detail === "trial") this._focusTrial = Date.now();
    this.setMode("extensions");
  }

  /** The extensions page was opened: the NeonPlan Print dot has done its job (only remembered for supporters). */
  private printOpened(): void {
    if (!this._printDot) return;
    this._printDot = false;
    markPrintSeen();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.onKey);
    this.mirrorLeave();
    this.tt.stop();
    this.locateLab?.();
    this.locateLab = null;
  }

  /** Ask the browser for a SpaceMouse (WebHID needs a click, https or localhost, and Chrome or Edge). */
  private connectSpaceMouse(): void {
    if (!spaceMouseSupported()) {
      alert(this.t("spacemouse_unsupported"));
      return;
    }
    requestSpaceMouse().then(
      () => (this._space = spaceMouse.connected),
      (err) => console.warn("NeonPlan 3D: SpaceMouse", err),
    );
  }

  protected render() {
    if (this.hass && !languageReady(this.hass.language)) return nothing;
    if (this.mirrorKey) return this.renderMirror();
    this.checkOffers();
    const b = this.data.building;
    setCustomStyles(b?.settings.styles_custom);
    const saveState = this.data.saveState;
    return html`
      <div class="fp3d-app ${(this._clean || this.phoneOn) && this._mode === "view" ? "fp3d-clean" : ""}" style=${this._accent ? `--fp3d-accent:${this._accent}` : ""}>
        ${this._micProbe && this.hass ? html`<fp3d-mic-probe .hass=${this.hass} .building=${b} @close=${() => ((this._micProbe = false), micProbeDone())}></fp3d-mic-probe>` : nothing}
        ${(this._clean || this.phoneOn) && this._mode === "view" ? nothing : html`<header class="fp3d-header">
          <ha-menu-button .hass=${this.hass} .narrow=${this.narrow}></ha-menu-button>
          <h1>NeonPlan 3D</h1>
          ${this.data.plans.length > 1 || (this.isAdmin && this.data.plans.length > 0)
            ? html`<fp3d-plan-picker
                .hass=${this.hass}
                .plans=${this.data.plans}
                .current=${this.data.planId}
                ?admin=${this.isAdmin}
                @plan-pick=${(e: CustomEvent<{ plan: string }>) => this.pickPlan(e.detail.plan)}
                .alerts=${this.alertCounts()}
                @plan-new=${() => this.openFunSettings("plans")}
                @plan-manage=${() => this.openFunSettings("plans")}
                @plan-overview=${() => (this._overview = true)}
                @plan-site=${() => this.showSite()}
                .site=${this._site}
                .hasSite=${this.data.plans.some((p) => p.site?.on)}
              ></fp3d-plan-picker>`
            : nothing}
          ${this._overview
            ? html`<fp3d-plan-overview
                .hass=${this.hass}
                .plans=${this.data.plans}
                .buildings=${this.planBuildings()}
                .current=${this.data.planId}
                @plan-pick=${(e: CustomEvent<{ plan: string }>) => {
                  this._overview = false;
                  this.pickPlan(e.detail.plan);
                }}
                @close=${() => (this._overview = false)}
              ></fp3d-plan-overview>`
            : nothing}
          ${this.isAdmin
            ? html`<div class="fp3d-seg" role="tablist">
                <button role="tab" aria-pressed=${this._mode === "view"} @click=${() => this.setMode("view")}>${this.t("view")}</button>
                <button role="tab" aria-pressed=${this._mode === "editor"} @click=${() => this.setMode("editor")}>${this.t("editor")}</button>
                <button role="tab" class="fp3d-tab-ext" aria-pressed=${this._mode === "extensions"} @click=${() => this.setMode("extensions")}>
                  ✦ ${this.t("ext_tab")}${this._readyPacks
                    ? html`<span class="fp3d-badge" title=${this.t("ext_badge_ready_hint")}>⬇ ${this.t("ext_badge_ready", { n: this._readyPacks })}</span>`
                    : this._newOffers
                      ? html`<span class="fp3d-badge" title=${this.t("offers_dot")}>${this.t("ext_badge_new", { n: this._newOffers })}</span>`
                      : this._printDot
                        ? html`<span class="fp3d-badge" title=${this.t("print_dot_hint")}>${this.t("print_dot")}</span>`
                        : nothing}
                </button>
              </div>`
            : nothing}
          <span class="fp3d-grow"></span>
          ${this._mode === "view" && b?.floors.some((f) => f.rooms.length)
            ? html`<button
                  class="fp3d-opts-btn"
                  aria-expanded=${this._optsOpen}
                  title=${this.t("view_options")}
                  aria-label=${this.t("view_options")}
                  @click=${() => (this._optsOpen = !this._optsOpen)}
                >
                  ⚙
                </button>
                <div class="fp3d-view-opts ${this._optsOpen ? "fp3d-opts-open" : ""}">
                <button class="fp3d-chip" aria-pressed=${this._phone} title=${this.t("now_setting_hint")} @click=${() => this.setPhone(!this._phone)}>📱 ${this.t("now_setting")}</button>
                <div class="fp3d-seg fp3d-quality" role="group" aria-label=${this.t("quality")}>
                ${(["auto", "low", "high"] as Quality[]).map(
                  (q) => html`<button aria-pressed=${this._quality === q} @click=${() => this.setQuality(q)}>${this.t(`quality_${q}`)}</button>`,
                )}
              </div>
              <div class="fp3d-seg fp3d-quality" role="group" aria-label=${this.t("style")}>
                <label class="fp3d-style-pick" title=${this.t("style")}>
                  <span aria-hidden="true">🎨</span>
                  <select
                    aria-label=${this.t("style")}
                    @change=${(e: Event) => {
                      this._theme = (e.target as HTMLSelectElement).value;
                      prefs.set("theme", this._theme);
                    }}
                  >
                    ${styleOptions((k) => this.t(k), this._theme, { auto: true, house: true })}
                  </select>
                </label>
                <label class="fp3d-style-pick" title=${this.t("zoom_style_hint")}>
                  <span aria-hidden="true">🔍</span>
                  <select
                    aria-label=${this.t("zoom_style")}
                    @change=${(e: Event) => {
                      this._zoomStyle = (e.target as HTMLSelectElement).value;
                      prefs.set("zoom_style", this._zoomStyle);
                    }}
                  >
                    <option value="" ?selected=${!this._zoomStyle}>${this.t("zoom_style_off")}</option>
                    ${styleOptions((k) => this.t(k), this._zoomStyle, {})}
                  </select>
                </label>
                ${this._zoomStyle
                  ? html`<label class="fp3d-style-pick fp3d-zoom-late" title=${this.t("zoom_late_hint")}>
                      <span>${this.t("zoom_late_early")}</span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        aria-label=${this.t("zoom_late_hint")}
                        .value=${String(this._zoomLate)}
                        @input=${(e: Event) => {
                          this._zoomLate = Number((e.target as HTMLInputElement).value);
                          prefs.set("zoom_late", String(this._zoomLate));
                        }}
                      />
                      <span>${this.t("zoom_late_late")}</span>
                    </label>
                    <label class="fp3d-style-pick" title=${this.t("zoom_scope_hint")}>
                      <select
                        aria-label=${this.t("zoom_scope_hint")}
                        @change=${(e: Event) => {
                          this._zoomScope = (e.target as HTMLSelectElement).value;
                          prefs.set("zoom_scope", this._zoomScope);
                        }}
                      >
                        <option value="all" ?selected=${this._zoomScope !== "room"}>${this.t("zoom_scope_all")}</option>
                        <option value="room" ?selected=${this._zoomScope === "room"}>${this.t("zoom_scope_room")}</option>
                      </select>
                    </label>`
                  : nothing}
                <label class="fp3d-accent-pick" title=${this.t("accent_hint")}>
                  <input
                    type="color"
                    .value=${this._accent ?? "#37e0ff"}
                    aria-label=${this.t("accent")}
                    @input=${(e: Event) => {
                      this._accent = (e.target as HTMLInputElement).value;
                      prefs.set("accent", this._accent);
                    }}
                  />
                  ${this._accent
                    ? html`<button
                        class="fp3d-accent-reset"
                        title=${this.t("accent_reset")}
                        aria-label=${this.t("accent_reset")}
                        @click=${() => {
                          this._accent = null;
                          prefs.set("accent", "");
                        }}
                      >
                        ↺
                      </button>`
                    : nothing}
                </label>
              </div>
              <div class="fp3d-seg fp3d-quality" role="group" aria-label=${this.t("clock")} title=${this.t("clock")}>
                <span class="fp3d-seg-label" aria-hidden="true">🕐</span>
                ${(["off", "tl", "tr", "bl", "br"] as ClockPos[]).map(
                  (p) =>
                    html`<button aria-pressed=${this._clock === p} title=${this.t(`clock_${p}`)} aria-label=${this.t(`clock_${p}`)} @click=${() => {
                      this._clock = p;
                      prefs.set("clock", p);
                    }}>
                      ${p === "off" ? this.t("clock_off") : CLOCK_ARROW[p]}
                    </button>`,
                )}
              </div>
              <div class="fp3d-seg fp3d-quality" role="group" aria-label=${this.t("markers")}>
                ${(["none", "room", "important", "all"] as MarkerMode[]).map(
                  (m) =>
                    html`<button
                      aria-pressed=${this._markers === m}
                      title=${this.t("markers")}
                      @click=${() => {
                        this._markers = m;
                        prefs.set("markers", m);
                      }}
                    >
                      ${this.t(`markers_${m}`)}
                    </button>`,
                )}
              </div>
              <div class="fp3d-seg fp3d-quality" role="group" aria-label=${this.t("pin_size")} title=${this.t("pin_size")}>
                ${(["small", "normal", "large"] as const).map(
                  (k) =>
                    html`<button
                      aria-pressed=${this._pinSize === k}
                      @click=${() => {
                        this._pinSize = k;
                        prefs.set("pinSize", k);
                      }}
                    >
                      ${this.t(`pin_size_${k}`)}
                    </button>`,
                )}
              </div>
              <div class="fp3d-seg fp3d-quality" role="group" aria-label=${this.t("controls_side")} title=${this.t("controls_side")}>
                ${([false, true] as const).map(
                  (right) =>
                    html`<button
                      aria-pressed=${this._controlsRight === right}
                      title=${this.t(right ? "controls_right" : "controls_left")}
                      aria-label=${this.t(right ? "controls_right" : "controls_left")}
                      @click=${() => {
                        this._controlsRight = right;
                        prefs.set("controls", right ? "right" : "left");
                      }}
                    >
                      ${right ? "◨" : "◧"}
                    </button>`,
                )}
                ${this.isAdmin
                  ? html`<button
                        title=${`${this.t("start_view")}: ${this.t("start_view_set")}`}
                        aria-label=${this.t("start_view_set")}
                        @click=${() => this.rememberStartView()}
                        @mouseenter=${() => (this._pinHover = true)}
                        @mouseleave=${() => (this._pinHover = false)}
                        @focus=${() => (this._pinHover = true)}
                        @blur=${() => (this._pinHover = false)}
                      >
                        📌
                      </button>
                      ${this.data.building?.settings.start_view
                        ? html`<button title=${`${this.t("start_view")}: ${this.t("start_view_reset")}`} aria-label=${this.t("start_view_reset")} @click=${() => this.rememberStartView(true)}>📌✕</button>`
                        : nothing}`
                  : nothing}
                <button
                  aria-pressed=${this._keepView}
                  title=${`${this.t("keep_view")}: ${this.t("keep_view_hint")}`}
                  aria-label=${this.t("keep_view")}
                  @click=${() => {
                    this._keepView = !this._keepView;
                    prefs.set("keep_view", this._keepView ? "1" : "0");
                  }}
                >
                  ⌖
                </button>
                <button
                  aria-pressed=${this._angleLock}
                  title=${`${this.t("angle_lock")}: ${this.t("angle_lock_hint")}`}
                  aria-label=${this.t("angle_lock")}
                  @click=${() => {
                    this._angleLock = !this._angleLock;
                    prefs.set("angle_lock", this._angleLock ? "1" : "0");
                  }}
                >
                  🔒
                </button>
                <button
                  aria-pressed=${this._space === true}
                  title=${`${this.t("spacemouse")}: ${this.t(this._space ? "spacemouse_on" : "spacemouse_hint")}`}
                  aria-label=${this.t("spacemouse")}
                  @click=${() => this.connectSpaceMouse()}
                >
                  ✥
                </button>
                <button
                  aria-pressed=${this._stats}
                  title=${this.t("fps_title")}
                  @click=${() => {
                    this._stats = !this._stats;
                    prefs.set("stats", this._stats ? "1" : "0");
                  }}
                >
                  ${this.t("fps")}
                </button>
              </div>
              </div>`
            : nothing}
          ${this._mode === "editor" && saveState !== "idle"
            ? html`<span class="fp3d-save fp3d-save-${saveState}">${this.t(saveState === "saving" ? "saving" : saveState === "saved" ? "saved" : "save_error")}</span>`
            : nothing}
          <span class="fp3d-version" title=${this.t("version_hint", { backend: this.data.backendVersion ?? "?" })}>v${this.data.frontendVersion}</span>
        </header>`}
        ${this._clean && this._mode === "view" ? nothing : this.renderNotices()}
        ${this.data.error && !b ? html`<p class="fp3d-message">${this.t("load_error")}: ${this.data.error}</p>` : nothing}
        ${!b && !this.data.error ? html`<p class="fp3d-message">${this.t("loading")}</p>` : nothing}
        ${b
          ? this._mode === "editor" && this.isAdmin
            ? this.renderEditor(b)
            : this._mode === "extensions" && this.isAdmin
              ? this.renderExtensions()
              : this.renderView(this._site ? (this.siteBuilding() ?? b) : b)
          : nothing}
        ${this.renderGift()}
      </div>
    `;
  }

  /**
   * A gift for everyone (the fun packs "Winter & Christmas" and "Pets"), once per admin until "don't show again": connected to the shop,
   * it is waiting under Extensions; not connected, a free customer account brings it (and connects the app).
   */
  private renderGift() {
    // a new id for the winter gift: who dismissed the Halloween one sees this one once
    const id = "fun_gifts_winter_2026";
    // only once the installed packs are known, so it never flashes up for whoever has both
    if (!this.isAdmin || this._giftLater || this._shopConnected === null || !this.data.packsLoaded || UNRELEASED.includes("fun_winter") || (hasFeature("fun_winter") && hasFeature("fun_pets"))) return nothing;
    try {
      if (localStorage.getItem(`neonplan3d.news.${id}`) === "never") return nothing;
    } catch {
      // no storage: shown each visit until "later"
    }
    const never = () => {
      try {
        localStorage.setItem(`neonplan3d.news.${id}`, "never");
      } catch {
        // a private window
      }
      this._giftLater = true;
    };
    const connected = this._shopConnected;
    return html`<div class="fp3d-gift-veil" @click=${(e: Event) => e.target === e.currentTarget && (this._giftLater = true)}>
      <div class="fp3d-gift" role="dialog" aria-label=${this.t(connected ? "gift_title" : "gift_title_free")}>
        <div class="fp3d-gift-pic">🎄 ❄️ 🐱 🐶</div>
        <h3>${this.t(connected ? "gift_title" : "gift_title_free")}</h3>
        <p>${this.t(connected ? "gift_text" : "gift_text_free")}</p>
        <div class="fp3d-gift-actions">
          ${connected
            ? html`<button class="fp3d-btn fp3d-primary" @click=${() => ((this._giftLater = true), this.setMode("extensions"))}>⬇ ${this.t("gift_install")}</button>`
            : html`<a class="fp3d-btn fp3d-primary" href=${registerUrl(this.hass?.language)} target="_blank" rel="noopener" @click=${() => (this._giftLater = true)}>🎁 ${this.t("gift_register")}</a>`}
          <button class="fp3d-btn" @click=${() => (this._giftLater = true)}>${this.t("news_later")}</button>
          <button class="fp3d-btn" @click=${never}>${this.t("news_never")}</button>
        </div>
      </div>
    </div>`;
  }

  /** Restart hint, save errors and unsaved edits from an earlier session. */
  private renderNotices() {
    const d = this.data;
    const notices = [];
    // water in the garden house while the house is shown: the warning comes here, with a way there
    for (const { plan, alert } of this.alertsElsewhere()) {
      const b = this.watch.others.get(plan);
      if (!b) continue;
      notices.push(
        html`<div class="fp3d-notice fp3d-notice-error">
          <span>⚠ ${this.t("plan_alert", { plan: planLabel(this.hass, d.plans, plan), text: alertText(this.hass, b, alert) })}</span>
          <button class="fp3d-btn" @click=${() => this.showElsewhere(plan, alert)}>${this.t("plan_alert_go")}</button>
        </div>`,
      );
    }
    if (d.needsRestart) {
      // an old bundle in the browser or the companion app: a reload helps, a restart does not
      if (d.versionGap === "frontend")
        notices.push(
          html`<div class="fp3d-notice fp3d-notice-warn">
            ${this.t("needs_reload", { frontend: d.frontendVersion, backend: d.backendVersion ?? "?" })}
            <button class="fp3d-btn" @click=${() => location.reload()}>${this.t("reload_page")}</button>
          </div>`,
        );
      else notices.push(html`<div class="fp3d-notice fp3d-notice-warn">${d.backendVersion ? this.t("needs_restart", { version: d.backendVersion, frontend: d.frontendVersion }) : this.t("needs_restart_old")}</div>`);
    }
    if (this._trialNote && this._trial && this.isAdmin) {
      const ended = this._trialNote === "ended";
      const date = this._trial.until ? trialDate(this._trial.until, this.hass?.language) : "";
      notices.push(
        html`<div class="fp3d-notice" role="note">
          <span>${ended ? this.t("trial_note_ended") : this.t("trial_note_ending", { date })}</span>
          ${ended
            ? html`<a class="fp3d-btn fp3d-primary" style="text-decoration:none" href=${shopUrl(this.hass?.language)} target="_blank" rel="noopener" @click=${() => (this._trialNote = null)}>${this.t("pro_shop")}</a>`
            : html`<button class="fp3d-btn fp3d-primary" @click=${() => ((this._trialNote = null), this.setMode("extensions"))}>${this.t("ext_tab")}</button>`}
          <button class="fp3d-btn" @click=${() => (this._trialNote = null)}>${this.t("close")}</button>
        </div>`,
      );
    }
    if (d.saveState === "error" && d.saveError) {
      notices.push(html`<div class="fp3d-notice fp3d-notice-error">${this.t("save_failed_detail", { error: d.saveError })}</div>`);
    }
    if (d.draft && this.isAdmin) {
      const at = new Date(d.draft.savedAt).toLocaleString(this.hass?.language);
      notices.push(
        html`<div class="fp3d-notice">
          <span>${this.t(d.draft.conflict ? "draft_conflict" : "draft_found", { time: at })}</span>
          <button class="fp3d-btn fp3d-primary" @click=${() => d.restoreDraft()}>${this.t("draft_restore")}</button>
          <button class="fp3d-btn" @click=${() => d.discardDraft()}>${this.t("draft_discard")}</button>
        </div>`,
      );
    }
    return notices.length ? html`<div class="fp3d-notices">${notices}</div>` : nothing;
  }

  /** The extensions page (shop connection, Pro add-ons, packs); it comes with the editor bundle. */
  private renderExtensions() {
    if (!this._editorReady) {
      loadEditor().then(
        () => (this._editorReady = true),
        (err: unknown) => (this.data.error = String(err)),
      );
      return html`<div class="fp3d-empty"><p>${this.t("loading")}</p></div>`;
    }
    return html`<fp3d-extensions
      class="fp3d-body"
      .hass=${this.hass}
      .packs=${this.data.packs}
      .building=${this.data.building}
      @building-edit=${(e: CustomEvent<Building>) => this.data.edit(e.detail)}
      @open-fun-settings=${() => this.openFunSettings()}
      @packs-changed=${() => void this.data.reloadPacks()}
      @offers-seen=${() => (this._newOffers = 0)}
      @packs-ready=${(e: CustomEvent<number>) => (this._readyPacks = e.detail)}
      @trial-changed=${(e: CustomEvent<Trial | null>) => (this._trial = e.detail)}
      .focusTrial=${this._focusTrial}
    ></fp3d-extensions>`;
  }

  private renderEditor(b: Building) {
    if (!this._editorReady) {
      loadEditor().then(
        () => (this._editorReady = true),
        (err: unknown) => (this.data.error = String(err)),
      );
      return html`<div class="fp3d-empty"><p>${this.t("loading")}</p></div>`;
    }
    return html`<fp3d-editor
      class="fp3d-body"
      .hass=${this.hass}
      .building=${b}
      .planId=${this.data.planId}
      .plans=${this.data.plans}
      .trash=${this.data.trash}
      .locatePlan=${this.data.locatePlan}
      @plan-pick=${(e: CustomEvent<{ plan: string }>) => this.pickPlan(e.detail.plan)}
      @plans-changed=${() => void this.data.reloadPlans()}
      .narrow=${this.narrow}
      .packs=${this.data.packs}
      .trialDays=${trialOffered(this._trial) ? (this._trial?.days ?? 0) : 0}
      @packs-changed=${() => void this.data.reloadPacks()}
      @director-here=${() => (this._director = directorOnHere())}
      @voice-here=${() => {
        this._voiceHere = voiceOnHere();
        this._screen = screenName();
      }}
      @mic-probe=${() => loadVoice().then(() => (this._micProbe = true)).catch(() => undefined)}
      @open-extensions=${this.openExtensions}
      @building-changed=${(e: CustomEvent<{ building: Building }>) => this.data.edit(e.detail.building)}
    ></fp3d-editor>`;
  }

  private toEditor(m: FromMirror): void {
    try {
      this.mirrorCh?.postMessage(m);
    } catch {
      /* closed */
    }
  }

  private readonly mirrorLeave = () => {
    window.removeEventListener("pagehide", this.mirrorLeave);
    if (!this.mirrorCh) return;
    this.toEditor({ type: "bye" });
    this.mirrorCh.close();
    this.mirrorCh = null;
  };

  private onMirrorMessage(m: unknown): void {
    if (!isToMirror(m)) return;
    if (m.type === "bye") {
      this._mirrorGone = true;
      return;
    }
    // the camera stays where it was turned (as in the editor's 3D pane): a choice in the plan is only marked
    if (m.building) this._mirrorDoc = m.building;
    this._mirrorView = m.view;
    this._mirrorGone = false;
  }

  private mirrorFullscreen(): void {
    const el = this.renderRoot.querySelector<HTMLElement>(".fp3d-mirror");
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void el?.requestFullscreen?.().catch(() => undefined);
  }

  /** The 3D window: the editor's 3D view, big, for a second screen. Taps and drags go back to the editor. */
  private renderMirror() {
    const v = this._mirrorView;
    const b = this._mirrorDoc ?? this.data.building;
    if (!b) return html`<p class="fp3d-message">${this.t("loading")}</p>`;
    const house = !!v && houseTool(v.tool);
    const note = this._mirrorGone ? this.t("mirror_gone") : !v ? this.t("mirror_wait") : null;
    return html`<div class="fp3d-app fp3d-clean fp3d-mirror">
      <fp3d-view3d
        class="fp3d-body"
        .walkable=${false}
        .pivotMark=${true}
        .hass=${this.hass}
        .building=${b}
        .planId=${null}
        .noSave=${true}
        .packs=${this.data.packs}
        .floorId=${house ? null : (v?.floorId ?? b.floors[0]?.id ?? null)}
        .roomId=${null}
        .wallMode=${house ? "auto" : (v?.wallMode ?? "auto")}
        .explode=${false}
        .weather=${!!v?.fx}
        .petsOn=${!!v?.fx}
        .ghostOn=${!!v?.fx}
        .sunFx=${!!v?.fx}
        .keepRoof=${house}
        .markerMode=${"important"}
        .heatMode=${"none"}
        .theme=${v?.style ?? this._theme}
        .showEnergy=${false}
        .holograms=${v?.tool === "energy" ? true : null}
        .flows=${false}
        ?furnish=${!!v?.furnish && !this._mirrorGone}
        .furnishTypes=${v?.tool === "energy" ? ENERGY_DEVICES : v?.tool === "roof" ? [] : null}
        .selectedFurniture=${v?.furniture ?? null}
        .selectedDevice=${v?.device ?? null}
        .quality=${this._quality}
        .floorThumbs=${false}
        .roomLabels=${v?.names ?? true}
        .floorStack=${house ? "stacked" : "single"}
        .panelOpen=${false}
        .alerts=${false}
        .scenes=${false}
        @furniture-select=${(e: CustomEvent<{ id: string | null }>) => this.toEditor({ type: "select", kind: "furniture", id: e.detail.id })}
        @device-select=${(e: CustomEvent<{ id: string | null }>) => this.toEditor({ type: "select", kind: "device", id: e.detail.id })}
        @furniture-move=${(e: CustomEvent<{ id: string; x: number; z: number }>) => this.toEditor({ type: "move", kind: "furniture", ...e.detail })}
        @device-move=${(e: CustomEvent<{ id: string; x: number; z: number }>) => this.toEditor({ type: "move", kind: "device", ...e.detail })}
        @floor-tap=${(e: CustomEvent<{ floorId: string | null }>) => this.toEditor({ type: "floor", floorId: e.detail.floorId })}
        @room-tap=${(e: CustomEvent<{ floorId: string | null; roomId: string | null }>) => this.toEditor({ type: "room", floorId: e.detail.floorId, roomId: e.detail.roomId })}
      ></fp3d-view3d>
      ${note ? html`<div class="fp3d-mirror-note">${note}</div>` : nothing}
      <div class="fp3d-mirror-bar">
        ${v && !house && !this._mirrorGone
          ? html`<div class="fp3d-seg">
              <button aria-pressed=${v.wallMode === "auto"} @click=${() => this.toEditor({ type: "walls", mode: "auto" })}>${this.t("walls_auto")}</button>
              <button aria-pressed=${v.wallMode === "cut"} @click=${() => this.toEditor({ type: "walls", mode: "cut" })}>${this.t("walls_cut")}</button>
            </div>`
          : nothing}
        <button class="fp3d-btn" title=${this.t("mirror_fullscreen_hint")} @click=${() => this.mirrorFullscreen()}>${this.t("mirror_fullscreen")}</button>
      </div>
    </div>`;
  }

  /** A single-row bar scrolls sideways with the mouse wheel (a desktop has no swipe). */
  private readonly onNavWheel = (e: WheelEvent) => {
    if (this._navWrap || !e.deltaY || e.deltaX) return;
    const nav = e.currentTarget as HTMLElement;
    if (nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft += e.deltaY;
    e.preventDefault();
  };

  private renderView(b: Building) {
    if (!b.floors.length || !b.floors.some((f) => f.rooms.length)) {
      return html`<div class="fp3d-empty">
        <p>${this.t(this.isAdmin ? "no_building_admin" : "no_building")}</p>
        ${this.isAdmin
          ? html`<button class="fp3d-btn fp3d-primary" @click=${() => this.setMode("editor")}>${this.t("open_editor")}</button>
              <p class="fp3d-phone-only">${this.t("phone_hint")}</p>`
          : nothing}
      </div>`;
    }
    const floor = b.floors.find((f) => f.id === this._floorId);
    const roomFloors = floor ? [floor] : b.floors;
    const tt = this.tt.active;
    // the room bar: not while travelling in time (its bar sits there); it stays when the eye tidies the rest away
    // (not released yet: only with the lab switch)
    const barMode = released("room_bar") ? this._roomBar : "off";
    const roomBar = barMode !== "off" && !tt;
    // the phone's list: while no room is open, nobody walks and the clean view is off
    // the phone view: the bar at the bottom, the list and the house check
    const now = this.phoneOn && !tt && !this._walking;
    // with the room bar the rooms live at the bottom: the top keeps only the floors (nothing at all with one floor)
    const roomChips = barMode === "off";
    return html`
      ${this._clean || this.phoneOn || (!roomChips && b.floors.length < 2) ? nothing : html`<nav class="fp3d-nav ${this._navWrap ? "fp3d-nav-wrap" : ""}" @wheel=${this.onNavWheel}>
        ${b.floors.length > 1
          ? html`<button class="fp3d-chip" aria-pressed=${this._floorId === null} @click=${() => {
                this._floorId = null;
                this._roomId = null;
              }}>
                ${this.t("all_floors")}
              </button>
              ${[...b.floors].reverse().map(
                (f) => html`<button
                  class="fp3d-chip"
                  aria-pressed=${f.id === this._floorId}
                  @click=${() => {
                    this._floorId = f.id;
                    this._roomId = null;
                  }}
                >
                  ${f.name}
                </button>`,
              )}
              ${roomChips ? html`<span class="fp3d-sep"></span>` : nothing}`
          : nothing}
        ${(roomChips ? roomFloors : []).flatMap((f) => [
          // in the house view the rooms of every floor follow a small floor label; a room without a name has
          // no button (an empty chip would only take space, #370)
          roomFloors.length > 1 && zonesOf(f).some((r) => r.name.trim()) ? html`<span class="fp3d-nav-floor">${f.name}</span>` : nothing,
          // the rooms, then the outdoor areas acting as rooms (garden, terrace – #100)
          // several areas of one garden (front and back lawn with the same area and name) share one chip
          ...zonesOf(f)
            .filter((r, i, all) => r.name.trim() && !(r.outdoor && all.findIndex((x) => x.outdoor && x.area_id === r.area_id && x.name === r.name) < i))
            .map(
            (r) => html`<button
              class="fp3d-chip fp3d-room-chip"
              aria-pressed=${r.id === this._roomId}
              @click=${() => {
                if (b.floors.length > 1) this._floorId = f.id;
                this._roomId = r.id === this._roomId ? null : r.id;
              }}
            >
              ${r.name}
            </button>`,
          ),
        ])}
        <button
          class="fp3d-chip fp3d-nav-toggle"
          title=${this.t(this._navWrap ? "nav_row" : "nav_wrap")}
          aria-label=${this.t(this._navWrap ? "nav_row" : "nav_wrap")}
          aria-pressed=${this._navWrap}
          @click=${() => {
            this._navWrap = !this._navWrap;
            prefs.set("nav_wrap", this._navWrap ? "1" : "0");
          }}
        >
          ${this._navWrap ? "\u2194" : "\u2261"}
        </button>
      </nav>`}
      <div class="fp3d-stage-wrap ${this._roomId ? "fp3d-room-open" : ""} ${this._controlsRight ? "fp3d-side-right" : ""} ${tt ? "fp3d-tt" : ""} ${roomBar ? "fp3d-has-bar" : ""} ${now ? `fp3d-phone fp3d-now-${this._nowMode}` : ""}">
        <fp3d-view3d
          class="fp3d-body"
          @walk-change=${(e: CustomEvent<{ walking: boolean }>) => (this._walking = e.detail.walking)}
          .pivotMark=${this._pinHover}
          .hass=${this.tt.hass(this.hass)}
          .replay=${this.tt.session?.replay ?? null}
          .building=${b}
          .planId=${this._site ? null : this.data.planId}
          .noSave=${this._site}
          .packs=${this.data.packs}
          .trialDays=${trialOffered(this._trial) ? (this._trial?.days ?? 0) : 0}
          .floorStack=${this._floorStack}
          .roomLabels=${this._roomNames}
          .controlsRight=${this._controlsRight}
          .keepView=${this._keepView}
          .angleLock=${this._angleLock}
          ?trail=${this._trail}
          .cameraWall=${this._cameraWall && !tt}
          @camera-wall-close=${() => (this._cameraWall = false)}
          @camera-wall-open=${() => (this._cameraWall = true)}
          .clean=${this._clean || this.phoneOn}
          .cleanButton=${!this.phoneOn}
          .rooms=${now && this._solo && this._roomId ? [this._roomId] : null}
          @clean-toggle=${() => {
            this._clean = !this._clean;
            prefs.set("clean", this._clean ? "1" : "0");
          }}
          .weather=${this._weather}
          .director=${this._director}
          .voice=${this._voiceHere}
          .screen=${this._screen || null}
          .panelOpen=${!!this._roomId}
          .floorId=${b.floors.length > 1 ? this._floorId : (b.floors[0]?.id ?? null)}
          .roomId=${this._roomId}
          .wallMode=${this._wallMode}
          .explode=${this._explode}
          .keepRoof=${this._keepRoof}
          .plain=${this._plain}
          .markerMode=${this._markers}
          .pinSize=${this._pinSize}
          .heatMode=${this._heat}
          .theme=${this._theme}
          .zoomStyle=${this._zoomStyle}
          .zoomLate=${this._zoomLate}
          .zoomScope=${this._zoomScope}
          .clock=${this._clock}
          .accent=${this._accent}
          ?furnish=${this._furnish && !tt}
          .selectedFurniture=${this._selFurniture}
          @furniture-select=${(e: CustomEvent<{ id: string | null }>) => (this._selFurniture = e.detail.id)}
          @furniture-move=${this.moveFurniture}
          @device-select=${(e: CustomEvent<{ id: string | null }>) => (this._selDevice = e.detail.id)}
          @device-move=${this.moveDevice}
          .quality=${this._quality}
          ?showStats=${this._stats}
          @status-change=${() => this.phoneOn && setTimeout(() => this.phoneShell()?.requestUpdate(), 0)}
          @room-tap=${this.onRoomTap}
          @open-extensions=${this.openExtensions}
          @floor-tap=${(e: CustomEvent<{ floorId: string | null }>) => {
            this._floorId = e.detail.floorId;
            this._roomId = null;
          }}
          @back=${() => this.back()}
        ></fp3d-view3d>
        ${this._roomId && !this._walking && !(now && this._nowMode === "check")
          ? html`<fp3d-room-panel
              ?walk=${true}
              @walk-here=${() => this.view3d()?.walkHere()}
              class="fp3d-room-panel"
              ?collapsible=${this.phoneOn}
              @camera-look=${(e: CustomEvent<{ entity: string }>) => this.view3d()?.lookThrough(e.detail.entity)}
              .hass=${this.tt.hass(this.hass)}
              ?readOnly=${tt}
              .room=${b.floors.flatMap((f) => zonesOf(f)).find((r) => r.id === this._roomId) ?? null}
              .floor=${b.floors.find((f) => zonesOf(f).some((r) => r.id === this._roomId)) ?? null}
              .building=${b}
              .confirmEntities=${confirmEntities(this.hass, b.floors, b.settings.roof?.windows)}
              .sheets=${this._roomId ? (this.view3d()?.roomSheets(this._roomId) ?? null) : null}
              @sheet-open=${(e: CustomEvent<{ id: string }>) => this.openSheet(e.detail.id)}
              @close=${() => (this._roomId = null)}
            ></fp3d-room-panel>`
          : nothing}
        ${now
          ? html`<fp3d-phone-shell
              .hass=${this.hass}
              .building=${b}
              .view=${() => this.view3d()}
              .floorId=${this._floorId}
              .roomId=${this._roomId}
              .solo=${this._solo}
              .extras=${this.phoneExtras()}
              .watts=${(w: number) => formatPower(this.hass, w)}
              @phone-mode=${(e: CustomEvent<NowMode>) => (this._nowMode = e.detail)}
              @phone-room=${(e: CustomEvent<{ floorId: string | null; roomId: string | null }>) => {
                // into the room (or onto the whole floor): the house flies there, the room's panel comes up
                this._floorId = b.floors.length > 1 || e.detail.roomId ? e.detail.floorId : null;
                this._roomId = e.detail.roomId;
              }}
              @phone-solo=${(e: CustomEvent<boolean>) => {
                this._solo = e.detail;
                prefs.set("phone_solo", this._solo ? "1" : "0");
              }}
              @phone-more=${(e: CustomEvent<string>) => this.phoneMore(e.detail)}
            ></fp3d-phone-shell>`
          : nothing}
        ${this._phoneAsk && !tt
          ? html`<div class="fp3d-now-ask" role="dialog">
              <span>${this.t("now_try")}</span>
              <button class="fp3d-chip" @click=${() => this.setPhone(true)}>${this.t("now_try_yes")}</button>
              <button class="fp3d-chip" @click=${() => this.setPhone(false)}>${this.t("now_try_no")}</button>
            </div>`
          : nothing}
        ${roomBar
          ? html`<fp3d-room-bar
              class="fp3d-room-bar"
              .hass=${this.hass}
              .building=${b}
              .floorId=${b.floors.length > 1 ? this._floorId : (b.floors[0]?.id ?? null)}
              .roomId=${this._roomId}
              ?favorites=${barMode === "all"}
              @room-pick=${(e: CustomEvent<{ floorId: string; roomId: string }>) => {
                // straight into the room, also from the house view or another floor
                if (b.floors.length > 1) this._floorId = e.detail.floorId;
                this._roomId = e.detail.roomId === this._roomId ? null : e.detail.roomId;
              }}
            ></fp3d-room-bar>`
          : nothing}
        ${this.tt.session ? html`<fp3d-time-bar .session=${this.tt.session}></fp3d-time-bar>` : nothing}
        ${this._clean || (now && !this._showOpen) ? nothing : html`<div class="fp3d-overlay">
          <div class="fp3d-show-wrap">
            <button class="fp3d-chip" aria-haspopup="true" aria-expanded=${this._showOpen} @click=${() => (this._showOpen = !this._showOpen)}>${this.t("show_menu")} <span class="fp3d-caret">▾</span></button>
            ${this._showOpen
              ? html`<div class="fp3d-show-veil" @click=${() => (this._showOpen = false)}></div>
                  <div class="fp3d-show-panel">
          <div class="fp3d-seg">
            <button aria-pressed=${this._wallMode === "auto"} @click=${() => this.setWallMode("auto")}>${this.t("walls_auto")}</button>
            <button aria-pressed=${this._wallMode === "cut"} @click=${() => this.setWallMode("cut")}>${this.t("walls_cut")}</button>
          </div>
          <div class="fp3d-seg" title=${this.t("plain_hint")}>
            <button aria-pressed=${!this._plain} @click=${() => this.setPlain(false)}>${this.t("plain_off")}</button>
            <button aria-pressed=${this._plain} @click=${() => this.setPlain(true)}>${this.t("plain_on")}</button>
          </div>
          ${released("room_bar")
            ? html`<div class="fp3d-seg" title=${this.t("room_bar_hint")}>
                <button aria-pressed=${this._roomBar === "off"} @click=${() => this.setRoomBar("off")}>${this.t("room_bar_none")}</button>
                <button aria-pressed=${this._roomBar === "rooms"} @click=${() => this.setRoomBar("rooms")}>${this.t("room_bar_rooms")}</button>
                <button aria-pressed=${this._roomBar === "all"} @click=${() => this.setRoomBar("all")}>${this.t("room_bar_all")}</button>
              </div>`
            : nothing}
          ${b.floors.length > 1 && !this._floorId
            ? html`<div class="fp3d-seg">
                <button aria-pressed=${this._explode} @click=${() => this.setExplode(true)}>${this.t("floors_apart")}</button>
                <button aria-pressed=${!this._explode} @click=${() => this.setExplode(false)}>${this.t("floors_stacked")}</button>
              </div>`
            : nothing}
          ${!this._floorId && b.settings.roof.type !== "none"
            ? html`<div class="fp3d-seg">
                <button aria-pressed=${this._keepRoof} title=${this.t("roof_keep_hint")} @click=${() => this.setKeepRoof(!this._keepRoof)}>${this.t("roof_keep")}</button>
              </div>`
            : nothing}
          ${b.floors.length > 1 && this._floorId
            ? html`<div class="fp3d-seg" role="group" aria-label=${this.t("card_floor_stack")}>
                ${(["dim", "stacked", "single"] as FloorStack[]).map(
                  (m) =>
                    html`<button
                      aria-pressed=${this._floorStack === m}
                      @click=${() => {
                        this._floorStack = m;
                        prefs.set("floor_stack", m);
                      }}
                    >
                      ${this.t(`floor_stack_short_${m}` as I18nKey)}
                    </button>`,
                )}
              </div>`
            : nothing}
          <div class="fp3d-seg" role="group" aria-label=${this.t("heatmap")}>
            ${(["none", "temperature", "humidity", "co2", "values"] as HeatMode[]).map(
              (m) =>
                html`<button
                  aria-pressed=${this._heat === m}
                  @click=${() => {
                    this._heat = m;
                    prefs.set("heat", m);
                  }}
                >
                  ${this.t(m === "none" ? "heat_off" : (`heat_short_${m}` as I18nKey))}
                </button>`,
            )}
          </div>
          <button
            class="fp3d-chip"
            aria-pressed=${this._roomNames}
            @click=${() => {
              this._roomNames = !this._roomNames;
              prefs.set("room_names", this._roomNames ? "1" : "0");
            }}
          >
            ${this.t("room_names_short")}
          </button>
          <button
            class="fp3d-chip"
            aria-pressed=${this._trail}
            title=${this.t("trail_hint")}
            @click=${() => {
              this._trail = !this._trail;
              prefs.set("trail", this._trail ? "1" : "0");
            }}
          >
            ${hasFeature("camera_cockpit") ? "" : "🔒 "}${this.t("trail_short")}
          </button>
          <button
            class="fp3d-chip"
            aria-pressed=${this._cameraWall}
            title=${this.t("camera_wall_hint")}
            @click=${() => (this._cameraWall = !this._cameraWall)}
          >
            ${hasFeature("camera_cockpit") ? "" : "🔒 "}${this.t("cameras_short")}
          </button>
          <button
            class="fp3d-chip"
            aria-pressed=${this._weather}
            title=${this.t("weather_hint")}
            @click=${() => {
              this._weather = !this._weather;
              prefs.set("weather", this._weather ? "1" : "0");
            }}
          >
            ${hasFeature("weather") ? "" : "🔒 "}${this.t("weather_short")}
          </button>
                  </div>`
              : nothing}
          </div>
          <button class="fp3d-chip fp3d-tt-chip" aria-pressed=${tt} title=${this.t("tt_hint")} @click=${() => this.toggleTimeTravel()}>
            ${hasFeature("time_travel") ? "⏪" : "🔒"} ${this.t("tt_chip")}
          </button>
          ${this._roomId || (this._floorId && b.floors.length > 1)
            ? html`<button class="fp3d-chip" @click=${() => this.back()}>${this.t("back")}</button>`
            : nothing}
        </div>`}
        ${this._furnish
          ? html`<div class="fp3d-furnish-bar">
              ${this._selFurniture
                ? html`<span>${this.furnitureName(this._selFurniture)}</span>
                    ${this.renderSizeFields(this._selFurniture)}
                    <button class="fp3d-chip" @click=${() => this.turnFurniture(-45)}>↺ 45°</button>
                    <button class="fp3d-chip" @click=${() => this.turnFurniture(45)}>↻ 45°</button>
                    <button class="fp3d-chip" title=${this.t("furn_mirror_hint")} @click=${() => this.editFurniture(this._selFurniture!, (f) => (f.mirror = !f.mirror))}>⇋ ${this.t("furn_mirror")}</button>
                    <button class="fp3d-chip fp3d-danger-chip" @click=${() => this.deleteFurniture()}>${this.t("delete")}</button>`
                : this._selDevice
                  ? html`<span>${entityName(this.hass, this._selDevice)}</span>
                      ${this.renderDeviceFields(this._selDevice)}
                      <button class="fp3d-chip" @click=${() => this.turnDevice(-this.turnStep())}>↺ ${this.turnStep()}°</button>
                      <button class="fp3d-chip" @click=${() => this.turnDevice(this.turnStep())}>↻ ${this.turnStep()}°</button>
                      <button class="fp3d-chip fp3d-danger-chip" @click=${() => this.deleteDevice()}>${this.t("delete")}</button>`
                  : html`<span>${this.t("furnish_hint")}</span>`}
              <button class="fp3d-chip fp3d-chip-on" @click=${() => ((this._furnish = false), (this._selFurniture = null), (this._selDevice = null))}>${this.t("done")}</button>
            </div>`
          : nothing}
      </div>
    `;
  }

  static styles = [
    tokens,
    controls,
    css`
      .fp3d-gift-veil {
        position: fixed;
        inset: 0;
        z-index: 40;
        display: grid;
        place-items: center;
        padding: 16px;
        background: rgba(2, 6, 14, 0.55);
      }
      .fp3d-gift {
        max-width: 440px;
        padding: 22px 22px 18px;
        border-radius: 18px;
        border: 1px solid #ff9a3c;
        background: var(--fp3d-panel, #0d1628);
        box-shadow: 0 0 40px rgba(255, 154, 60, 0.3);
        text-align: center;
      }
      .fp3d-gift-pic {
        font-size: 34px;
        letter-spacing: 6px;
      }
      .fp3d-gift h3 {
        margin: 10px 0 6px;
      }
      .fp3d-gift p {
        margin: 0 0 14px;
        color: var(--fp3d-muted, #a9b8d4);
      }
      .fp3d-gift-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        justify-content: center;
      }
      .fp3d-badge {
        display: inline-block;
        margin-left: 6px;
        padding: 1px 8px;
        border-radius: 999px;
        background: #ffb547;
        color: #1a1204;
        font-size: 0.78em;
        font-weight: 700;
        line-height: 1.5;
        box-shadow: 0 0 10px rgba(255, 181, 71, 0.7);
        vertical-align: middle;
        white-space: nowrap;
        animation: fp3d-badge-in 1.6s ease-out 2;
      }
      @keyframes fp3d-badge-in {
        0% {
          box-shadow: 0 0 0 0 rgba(255, 181, 71, 0.9);
        }
        100% {
          box-shadow: 0 0 0 10px rgba(255, 181, 71, 0);
        }
      }
      :host {
        display: block;
        /* HA gives the custom panel's parent no explicit height, so 100% collapses. The parent may pad itself by the
           screen's safe areas (notches; some themes set them on every screen): those are taken off, or the panel is
           taller than the window and its bottom is cut off (#529). */
        height: calc(100vh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px));
        background: var(--fp3d-bg);
      }
      /* dvh only where the browser knows it: a line with var() is not dropped while it is read, so a WebView without
         dvh (Chrome before 108, the Fire 7) lost the height altogether and the 3D view stayed empty (idea: CasaNeon) */
      @supports (height: 100dvh) {
        :host {
          height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px));
        }
      }
      .fp3d-app {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
      }
      .fp3d-header {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 6px 14px 6px 4px;
        min-height: 52px;
        border-bottom: 1px solid var(--fp3d-line);
        background: var(--fp3d-chrome-solid);
        flex-wrap: wrap;
        /* the header's menus (the floor plan picker) open over the editor's tool bar and the 3D view below */
        position: relative;
        z-index: 30;
      }
      ha-menu-button {
        color: var(--fp3d-text);
      }
      h1 {
        font-family: var(--fp3d-title-font);
        font-weight: 700;
        font-size: 19px;
        letter-spacing: -0.01em;
        margin: 0 4px 0 8px;
        white-space: nowrap;
      }
      .fp3d-notices {
        display: grid;
        gap: 6px;
        padding: 8px 14px 0;
      }
      .fp3d-notice {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 12px;
        padding: 9px 12px;
        border-radius: 10px;
        border: 1px solid var(--fp3d-line);
        background: var(--fp3d-chrome-solid);
        font-size: 13.5px;
      }
      .fp3d-notice span {
        flex: 1;
        min-width: 200px;
      }
      .fp3d-notice-warn {
        border-color: rgba(255, 181, 71, 0.6);
        color: var(--fp3d-warm);
      }
      .fp3d-notice-error {
        border-color: rgba(255, 107, 139, 0.6);
        color: var(--fp3d-danger);
        word-break: break-word;
      }
      .fp3d-chip-on {
        background: var(--fp3d-accent);
        color: var(--fp3d-accent-text);
      }
      .fp3d-furnish-bar {
        position: absolute;
        left: 50%;
        bottom: 16px;
        transform: translateX(-50%);
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 8px;
        max-width: calc(100% - 24px);
        padding: 8px 10px 8px 16px;
        border-radius: 999px;
        background: var(--fp3d-chrome);
        box-shadow: var(--fp3d-shadow);
        font-size: 13.5px;
      }
      .fp3d-size-select {
        font: inherit;
        color: var(--fp3d-text);
        background: var(--fp3d-chrome-solid);
        border: 1px solid var(--fp3d-line);
        border-radius: 999px;
        padding: 4px 10px;
      }
      .fp3d-size {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        color: var(--fp3d-muted);
      }
      .fp3d-size input {
        width: 58px;
        padding: 5px 6px;
        border: 1px solid rgba(127, 127, 127, 0.35);
        border-radius: 8px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 13px;
      }
      .fp3d-danger-chip {
        color: var(--fp3d-danger);
      }
      .fp3d-grow {
        flex: 1;
      }
      .fp3d-save {
        font-size: 12.5px;
        color: var(--fp3d-muted);
      }
      /* the view options (quality, look, symbols, side) fold behind ⚙ on every screen: a tidy header */
      .fp3d-opts-btn {
        display: grid;
        place-items: center;
        order: 3;
        width: 36px;
        height: 36px;
        border: 1px solid var(--fp3d-line);
        border-radius: 10px;
        background: transparent;
        color: var(--fp3d-text);
        font-size: 17px;
        cursor: pointer;
      }
      .fp3d-opts-btn[aria-expanded="true"] {
        color: var(--fp3d-accent);
        border-color: var(--fp3d-accent);
      }
      .fp3d-view-opts {
        display: none;
      }
      .fp3d-view-opts.fp3d-opts-open {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        order: 5;
        width: 100%;
      }
      /* phones: version and grow move with it */
      @media (max-width: 700px) {
        .fp3d-version {
          order: 4;
        }
        .fp3d-header .fp3d-grow {
          display: none;
        }
      }
      /* the installed version, at the far right of the header */
      .fp3d-version {
        margin-left: auto;
        font-size: 11.5px;
        color: var(--fp3d-muted);
        white-space: nowrap;
        opacity: 0.8;
      }
      .fp3d-save-error {
        color: var(--fp3d-danger);
      }
      .fp3d-body {
        flex: 1;
        min-height: 0;
      }
      .fp3d-mirror {
        /* the window is only the house: it lies over Home Assistant's sidebar and header */
        position: fixed;
        inset: 0;
        z-index: 1000;
        background: var(--fp3d-bg, #05070d);
      }
      .fp3d-mirror-note {
        position: absolute;
        top: 12px;
        left: 50%;
        transform: translateX(-50%);
        max-width: min(560px, 90%);
        padding: 8px 14px;
        border-radius: 10px;
        background: rgba(8, 12, 24, 0.86);
        border: 1px solid var(--fp3d-accent, #22d3ee);
        color: #e6f6ff;
        font-size: 14px;
        text-align: center;
        pointer-events: none;
        z-index: 5;
      }
      .fp3d-mirror-bar {
        position: absolute;
        bottom: 12px;
        right: 12px;
        z-index: 5;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      /* the colour well beside the look: a small round swatch, the reset arrow next to it */
      .fp3d-style-pick {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 0 6px;
      }
      .fp3d-zoom-late {
        font-size: 12px;
        color: var(--fp3d-muted, var(--fp3d-text));
      }
      .fp3d-zoom-late input {
        width: 110px;
      }
      .fp3d-style-pick select {
        background: var(--fp3d-chrome-solid);
        color: var(--fp3d-text);
        border: 1px solid var(--fp3d-line);
        border-radius: 10px;
        padding: 6px 8px;
        font: inherit;
        max-width: 230px;
      }
      .fp3d-accent-pick {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 0 4px;
      }
      .fp3d-accent-pick input[type="color"] {
        width: 22px;
        height: 22px;
        padding: 0;
        border: 1px solid var(--fp3d-line);
        border-radius: 50%;
        background: none;
        cursor: pointer;
      }
      .fp3d-accent-pick input[type="color"]::-webkit-color-swatch-wrapper {
        padding: 2px;
      }
      .fp3d-accent-pick input[type="color"]::-webkit-color-swatch {
        border: none;
        border-radius: 50%;
      }
      .fp3d-accent-reset {
        border: none;
        background: none;
        color: var(--fp3d-muted);
        cursor: pointer;
        font-size: 14px;
        padding: 0 2px;
      }
      .fp3d-nav {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 10px 14px;
        overflow-x: auto;
        scrollbar-width: none;
        flex: none;
      }
      /* a desktop shows a thin scrollbar while the pointer rests on the bar. Its room is kept all the time (an
         invisible thumb), so the bar does not grow on hover and the 3D view below does not jump; the bottom padding
         gives that room back (idea from TRusselo, #1053). Touch screens keep their overlay scrollbars. */
      @media (hover: hover) and (pointer: fine) {
        .fp3d-nav:not(.fp3d-nav-wrap) {
          scrollbar-width: thin;
          scrollbar-color: transparent transparent;
          padding-bottom: 3px;
        }
        .fp3d-nav:not(.fp3d-nav-wrap):hover {
          scrollbar-color: color-mix(in srgb, var(--fp3d-text) 35%, transparent) transparent;
        }
      }
      /* wrapped (several lines, scrolling up and down): the thin scrollbar on hover as before */
      .fp3d-nav-wrap:hover {
        scrollbar-width: thin;
      }
      /* wrapped: several lines, at most about three before the bar itself scrolls */
      .fp3d-nav-wrap {
        flex-wrap: wrap;
        overflow-x: visible;
        overflow-y: auto;
        max-height: 132px;
      }
      .fp3d-nav-floor {
        flex: none;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--fp3d-muted);
        margin-left: 6px;
      }
      .fp3d-nav-toggle {
        flex: none;
        margin-left: auto;
        position: sticky;
        right: 0;
        min-width: 34px;
        padding-left: 8px;
        padding-right: 8px;
      }
      .fp3d-nav .fp3d-chip {
        box-shadow: none;
        border: 1px solid var(--fp3d-line);
      }
      .fp3d-sep {
        flex: none;
        width: 1px;
        margin: 4px 4px;
        background: var(--fp3d-line);
      }
      .fp3d-stage-wrap {
        position: relative;
        flex: 1;
        min-height: 0;
        display: flex;
        container-type: size;
        container-name: fp3d;
      }
      .fp3d-stage-wrap fp3d-view3d {
        flex: 1;
      }
      .fp3d-room-panel {
        position: absolute;
        top: 58px;
        right: 14px;
        bottom: 14px;
        width: min(360px, calc(100% - 28px));
        display: flex;
        flex-direction: column;
        justify-content: flex-start;
        pointer-events: none;
      }
      /* the switches sit at the bottom (as in the card), where they never meet the energy values or warnings */
      fp3d-view3d {
        --fp3d-bottom-inset: 52px;
      }
      .fp3d-clean fp3d-view3d {
        --fp3d-bottom-inset: 0px;
      }
      .fp3d-furnish-bar {
        bottom: 68px;
      }
      /* time travel: its bar at the bottom; the switches, the buttons of the view and the room panel above it */
      .fp3d-tt > * {
        --fp3d-tt-h: 64px;
      }
      .fp3d-tt fp3d-view3d {
        --fp3d-bottom-inset: calc(52px + var(--fp3d-tt-h));
      }
      .fp3d-tt .fp3d-overlay {
        bottom: calc(var(--fp3d-tt-h) + 4px);
      }
      .fp3d-tt .fp3d-room-panel {
        bottom: calc(var(--fp3d-tt-h) + 6px);
      }
      .fp3d-tt-chip[aria-pressed="true"] {
        background: #ffb020;
        color: #1a1200;
      }
      /* the room bar: above the switches, beside the view's own buttons (search, eye, microphone) – nothing moves for it;
         beside an open room panel */
      .fp3d-room-bar {
        position: absolute;
        left: 148px;
        right: 12px;
        bottom: 56px;
      }
      .fp3d-side-right .fp3d-room-bar {
        left: 12px;
        right: 148px;
      }
      /* the eye tidied the switches away: the room bar sits at the bottom */
      .fp3d-clean .fp3d-room-bar {
        bottom: 12px;
      }
      .fp3d-room-open .fp3d-room-bar {
        right: calc(14px + min(360px, calc(100% - 28px)) + 10px);
      }
      /* phones and portrait tablets: panel as a sheet at the bottom, the switches step aside */
      @container fp3d ((max-width: 700px) or ((orientation: portrait) and (max-width: 1000px))) {
        .fp3d-room-open .fp3d-room-bar {
          display: none;
        }
        .fp3d-room-panel {
          top: auto;
          left: 8px;
          right: 8px;
          bottom: 8px;
          width: auto;
          height: 55%;
          justify-content: flex-end;
        }
        .fp3d-room-open .fp3d-overlay {
          display: none;
        }
        /* the view's own buttons (search, eye) step up above the sheet */
        .fp3d-room-open fp3d-view3d {
          --fp3d-bottom-inset: calc(55% + 8px);
        }
        /* phones: the time bar takes two rows; the switches make way for it */
        .fp3d-tt > * {
          --fp3d-tt-h: 100px;
        }
        .fp3d-tt .fp3d-overlay {
          display: none;
        }
        .fp3d-tt fp3d-view3d {
          --fp3d-bottom-inset: var(--fp3d-tt-h);
        }
      }
      /* the phone view: a bar at the bottom (Now, the rooms by floor, the blinds, More); the list is a page of its
         own above the bar, the house check a small card – the house and the list never share the screen */
      /* the view's own things step up above the bar; an open room's panel stands on it */
      .fp3d-phone fp3d-view3d {
        --fp3d-bottom-inset: calc(72px + env(safe-area-inset-bottom, 0px));
      }
      .fp3d-phone .fp3d-overlay {
        bottom: calc(76px + env(safe-area-inset-bottom, 0px));
      }
      .fp3d-phone .fp3d-room-panel {
        bottom: calc(70px + env(safe-area-inset-bottom, 0px));
        height: auto;
        max-height: calc(62% - 62px);
      }
      .fp3d-now-check fp3d-view3d {
        --fp3d-bottom-inset: 190px;
      }
      .fp3d-now-ask {
        position: absolute;
        left: 8px;
        right: 8px;
        top: 8px;
        z-index: 6;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        border-radius: 14px;
        background: var(--fp3d-panel-bg, rgba(13, 20, 34, 0.94));
        border: 1px solid var(--fp3d-line, rgba(120, 160, 255, 0.22));
        color: var(--fp3d-text, #e8f0ff);
      }
      .fp3d-now-ask span {
        flex: 1 1 180px;
      }
      /* search and eye on the right (#285): the bar leaves room there instead */
      .fp3d-side-right .fp3d-overlay {
        left: 12px;
        right: 100px;
      }
      /* an open room panel keeps the switches beside it, not over its last rows */
      .fp3d-room-open .fp3d-overlay {
        right: calc(min(360px, 100% - 28px) + 26px);
      }
      .fp3d-overlay {
        position: absolute;
        right: 12px;
        bottom: 12px;
        /* room for the search button and the eye beside it */
        left: 100px;
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 8px;
        align-items: center;
        pointer-events: none;
      }
      .fp3d-overlay > * {
        pointer-events: auto;
      }
      /* the view's switches in one "Show" menu that opens upwards */
      .fp3d-show-wrap {
        position: relative;
        display: inline-flex;
      }
      .fp3d-show-veil {
        position: fixed;
        inset: 0;
        z-index: 29;
      }
      .fp3d-show-panel {
        position: absolute;
        bottom: calc(100% + 8px);
        left: 50%;
        transform: translateX(-50%);
        z-index: 30;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        width: min(470px, 92vw);
        padding: 10px;
        border-radius: 16px;
        background: var(--fp3d-chrome-solid, #0d1628);
        border: 1px solid var(--fp3d-line, rgba(120, 190, 255, 0.22));
        box-shadow: var(--fp3d-shadow);
      }
      .fp3d-show-panel > .fp3d-seg {
        flex-wrap: wrap;
      }
      .fp3d-show-panel > .fp3d-chip {
        box-shadow: none;
      }
      .fp3d-caret {
        font-size: 0.8em;
        opacity: 0.7;
      }
      .fp3d-seg-label {
        display: inline-flex;
        align-items: center;
        padding: 0 4px 0 8px;
        opacity: 0.75;
      }
      .fp3d-quality button {
        padding: 5px 11px;
        min-height: 30px;
        font-size: 13px;
      }
      .fp3d-message,
      .fp3d-empty {
        padding: 32px 20px;
        color: var(--fp3d-muted);
        text-align: center;
      }
      .fp3d-phone-only {
        display: none;
      }
      @media (max-width: 600px) {
        .fp3d-phone-only {
          display: block;
        }
      }
      .fp3d-empty {
        display: grid;
        justify-items: center;
        gap: 12px;
        margin: auto;
      }
    `,
  ];
}

if (!customElements.get("neonplan3d-panel")) customElements.define("neonplan3d-panel", Floorplan3dPanel);
