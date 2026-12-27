import { create } from 'zustand';
import type { Status } from '../../../server/src/status/routes.ts';
import { api, messageOf } from './api.ts';
import { onLive } from './live.ts';

export type { Status };

interface BehindStore {
  status: Status | null;
  error: string | null;
  /** How long each recent ball took from being saved to reaching this page, in milliseconds. */
  delays: { seq: number; ms: number }[];
  /** Balls that never came, not even late. */
  missed: number;
  load: () => Promise<void>;
  /** Works out how far this device's clock is from the server's. Without it, delays mean nothing. */
  setClock: () => Promise<void>;
}

const KEEP = 24;
/** Add this to our clock to get the server's. Null until we know. */
let ahead: number | null = null;

export const useBehind = create<BehindStore>()((set) => ({
  status: null,
  error: null,
  delays: [],
  missed: 0,
  load: async () => {
    try {
      set({ status: await api<Status>('GET', '/status'), error: null });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },
  setClock: async () => {
    // The quickest answer is the one least held up on the way, so it gives the best estimate.
    let quickest = Number.POSITIVE_INFINITY;
    let best = 0;
    for (let i = 0; i < 5; i++) {
      const sent = Date.now();
      const { now } = await api<{ now: number }>('GET', '/ready');
      const trip = Date.now() - sent;
      if (trip >= quickest) continue;
      quickest = trip;
      best = now - (sent + trip / 2);
    }
    // Only now. The first answer includes setting up the connection, and would be far off.
    ahead = best;
  },
}));

let lastSeen = 0;
/** Numbers rise by one, so a jump is a ball that never came. One sent again later fills its place. */
function look({ seq }: { seq: number }): void {
  const jump = seq - lastSeen - 1;
  if (lastSeen > 0 && jump > 0) useBehind.setState(({ missed }) => ({ missed: missed + jump }));
  lastSeen = Math.max(lastSeen, seq);
}
onLive('replayed', look);
onLive('ball', look);

onLive('ball', ({ seq, at }) => {
  if (ahead === null) return;
  const ms = Math.max(0, Math.round(Date.now() + ahead - Date.parse(at)));
  useBehind.setState(({ delays }) => ({ delays: [...delays, { seq, ms }].slice(-KEEP) }));
});
