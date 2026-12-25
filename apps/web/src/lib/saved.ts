import { addBall, type Ball, type MatchView } from './match.ts';
import { MATCH_ID } from './which.ts';

/**
 * The last match seen, kept on the device so that the scorecard opens without a connection.
 *
 * Only the balls are saved. The scorecard is worked out from them again, which also checks them: if
 * anything is missing or damaged, there is no saved match rather than a wrong one.
 */
const CACHE = 'match';
/** Each match has its own place. The demo's name is the one it always had. */
const KEY = MATCH_ID === 'demo' ? '/saved-match' : `/saved-match/${MATCH_ID}`;
const SAVE_EVERY_MS = 10_000;

export interface SavedMatch {
  oversPerInnings: number;
  balls: Ball[];
}

export function rebuild({ oversPerInnings, balls }: SavedMatch): MatchView | null {
  let view: MatchView | null = null;
  for (const ball of balls) {
    const next = addBall(view, ball, oversPerInnings);
    if (typeof next === 'string') return null;
    view = next;
  }
  return view;
}

let savedAt = 0;

/** Called after every ball, but writes only now and then. `now` skips the wait. */
export function saveMatch(view: MatchView, oversPerInnings: number, now = false): void {
  if (!('caches' in window)) return;
  if (!now && Date.now() - savedAt < SAVE_EVERY_MS) return;
  savedAt = Date.now();
  const match: SavedMatch = { oversPerInnings, balls: view.balls };
  // Storage can be full or blocked. The live page does not depend on it.
  caches
    .open(CACHE)
    .then((cache) => cache.put(KEY, Response.json(match)))
    .catch(() => {});
}

export async function readSavedMatch(): Promise<MatchView | null> {
  try {
    const saved = await caches.match(KEY, { cacheName: CACHE });
    return saved ? rebuild(await saved.json()) : null;
  } catch {
    return null;
  }
}
