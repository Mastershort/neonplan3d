// One quiet line in the editor, once: a user who has worked with NeonPlan for two weeks is asked for a star on GitHub
// (most install through HACS and never see the repository). Only in the editor, only for admins with a drawn plan,
// never on a dashboard card. Any of its buttons closes it for good.

export const STAR_KEY = "neonplan3d.starAsk";
export const STAR_AFTER_DAYS = 14;
export const REPO_URL = "https://github.com/mastershort/neonplan3d";

/**
 * Whether to ask now, from what this browser keeps under STAR_KEY: nothing yet = the first visit (remember it, ask
 * later), "0" = closed for good, a time = the first visit.
 */
export function starAskDue(stored: string | null, now: number, rooms: number): { show: boolean; store?: string } {
  if (stored === "0") return { show: false };
  const first = Number(stored);
  if (stored === null || !Number.isFinite(first) || first <= 0 || first > now) return { show: false, store: String(now) };
  return { show: rooms > 0 && now - first >= STAR_AFTER_DAYS * 86_400_000 };
}
