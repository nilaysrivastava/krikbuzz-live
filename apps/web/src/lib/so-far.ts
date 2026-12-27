import type { Ball } from './match.ts';
import { MATCH_PATH } from './which.ts';

/** After this long, let the live connection send the balls instead. */
const PATIENCE_MS = 4_000;

/**
 * Every ball of the match so far, in one compressed answer.
 *
 * The page asks for it before its scripts have arrived (see index.html), so the score can be shown
 * the moment they run. The live connection then only has to send what came after.
 *
 * It is a shortcut and nothing more: null for any reason means that the live connection replays the
 * match from the first ball, as it always could.
 */
export async function matchSoFar(): Promise<Ball[] | null> {
  try {
    // Exactly the request that index.html started, or the browser would make it twice.
    const response = await fetch(`/api${MATCH_PATH}/balls?since=0`, {
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    return response.ok ? (await response.json()).balls : null;
  } catch {
    return null;
  }
}
