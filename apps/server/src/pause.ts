import { setTimeout as wait } from 'node:timers/promises';

/** Waits, but returns at once if the signal aborts. */
export async function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (ms > 0) await wait(ms, undefined, { signal }).catch(() => {});
}
