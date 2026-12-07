/**
 * Home Assistant rebuilds a wall tablet's dashboard after the screen woke, sometimes more than once, and every rebuild
 * puts up a new card. Since the plan shows at once (4.0.8) a floor tapped on one new card was lost to the next, which
 * started over from the start view (#1386). A new card with the same YAML put up within moments of the old one going
 * away carries on with the old one's floor and room; any later card starts from its start view as before.
 */
export interface CardView {
  /** The floor chosen (null: the house; undefined: none chosen, the configured floor applies). */
  floor: string | null | undefined;
  room: string | null;
  /** When the card went away (ms). */
  at: number;
}

/** How soon after the old card went away a new one carries on: a rebuild puts the new card up within a moment. */
export const CARRY_VIEW_MS = 5000;

/** The view a new card carries on with (taken once): only a recent one, and only for the same YAML. */
export function carriedView(views: Map<string, CardView>, key: string, now: number): CardView | null {
  const had = views.get(key);
  if (!had) return null;
  views.delete(key);
  return now - had.at <= CARRY_VIEW_MS ? had : null;
}
