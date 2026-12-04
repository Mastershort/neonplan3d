// The free trial of all extensions (4.1): seven days from the moment an admin starts it on the extensions page (or
// from a locked Pro feature). The shop tells through the catalog whether it may start, whether it runs and until when;
// the trial's packs end by themselves (the integration drops them at their "valid_until"). Pure helpers, so the panel
// (main bundle) and the extensions page (editor bundle) say the same.

/** The trial as the integration reports it (license/get `trial`); `had` is the end of the trial this installation had. */
export interface Trial {
  available: boolean;
  active: boolean;
  until: string | null;
  used: boolean;
  days: number;
  had?: string | null;
}

const DAY = 86_400_000;
/** The note before the end shows from this long before it (the fifth of seven days). */
export const TRIAL_ENDING_MS = 2 * DAY;
/** The one-time notes already shown in this browser (`ending@<until>`, `ended@<until>`). */
export const TRIAL_NOTES_KEY = "neonplan3d.trialNotes";

/** Whole days left, rounded up ("3 days" until the last hour of the third); 0 when it is over or has no end. */
export function trialDaysLeft(until: string | null | undefined, now: number): number {
  const end = until ? Date.parse(until) : NaN;
  if (!Number.isFinite(end) || end <= now) return 0;
  return Math.ceil((end - now) / DAY);
}

/** The end as the user reads it (date and time in their language); the raw text when it cannot be read. */
export function trialDate(until: string, lang: string | undefined): string {
  const end = new Date(until);
  return Number.isNaN(end.getTime()) ? until : end.toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" });
}

/** Whether the trial may be offered: a connected key the shop lets start it. */
export function trialOffered(trial: Trial | null | undefined): boolean {
  return !!trial?.available && !trial.active;
}

/**
 * Which one-time note is due: "ending" in the last two days of a running trial, "ended" once a trial this installation
 * had is over (the shop says used, not active). Each shows once per trial – `seen` holds the keys already shown.
 */
export function trialNote(trial: Trial | null | undefined, now: number, seen: readonly string[]): { kind: "ending" | "ended"; key: string } | null {
  if (!trial) return null;
  let note: { kind: "ending" | "ended"; key: string } | null = null;
  if (trial.active && trial.until) {
    const end = Date.parse(trial.until);
    if (Number.isFinite(end) && end > now && end - now <= TRIAL_ENDING_MS) note = { kind: "ending", key: `ending@${trial.until}` };
  } else if (trial.used && trial.had) {
    note = { kind: "ended", key: `ended@${trial.had}` };
  }
  return note && !seen.includes(note.key) ? note : null;
}

/** The notes shown in this browser (none without storage). */
export function seenTrialNotes(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(TRIAL_NOTES_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

export function markTrialNote(key: string): void {
  try {
    localStorage.setItem(TRIAL_NOTES_KEY, JSON.stringify([...seenTrialNotes().filter((k) => k !== key), key].slice(-6)));
  } catch {
    // a private window: shown again next time
  }
}
