import { create } from 'zustand';
import type { Reaction, ReactionCounts } from '../../../server/src/reactions/routes.ts';
import { api } from './api.ts';
import { onLive } from './live.ts';
import { MATCH_PATH } from './which.ts';

export type { Reaction };

/** A reaction floating up over the ground. */
export interface Floating {
  id: number;
  kind: Reaction;
  /** Where it starts, across the ground, from 0 to 1. */
  x: number;
  delay: number;
}

interface CheerStore {
  floating: Floating[];
  /** The latest reactions, for whatever wants to join in, such as the lights and the sound. */
  burst: { count: number } | null;
  react: (kind: Reaction) => void;
  gone: (id: number) => void;
}

const MOST_ON_SCREEN = 36;
const MOST_FROM_ONE_MESSAGE = 14;
const SEND_EVERY_MS = 1_000;
const MOST_AT_ONCE = 20;
let nextId = 0;

const float = (kind: Reaction, spread: number): Floating => ({
  id: nextId++,
  kind,
  x: Math.random(),
  delay: Math.random() * spread,
});

export const useCheers = create<CheerStore>()((set, get) => ({
  floating: [],
  burst: null,
  // Our own tap shows at once. The server hears about it with the rest of this second's taps.
  react: (kind) => {
    set({
      floating: [...get().floating, float(kind, 0)].slice(-MOST_ON_SCREEN),
      burst: { count: 1 },
    });
    waiting[kind] = Math.min(MOST_AT_ONCE, (waiting[kind] ?? 0) + 1);
    if (sending) return;
    sending = true;
    setTimeout(send, SEND_EVERY_MS);
  },
  gone: (id) => set({ floating: get().floating.filter((one) => one.id !== id) }),
}));

let waiting: ReactionCounts = {};
/** Ours that will come back in the next totals. They are on the screen already. */
const ours: ReactionCounts = {};
let sending = false;

function send(): void {
  sending = false;
  const counts = waiting;
  waiting = {};
  for (const [kind, count] of Object.entries(counts) as [Reaction, number][]) {
    ours[kind] = (ours[kind] ?? 0) + count;
  }
  // A lost clap is not worth an error message.
  void api('POST', `${MATCH_PATH}/reactions`, { counts }).catch(() => {});
}

onLive('reactions', ({ counts }) => {
  const others: Floating[] = [];
  let total = 0;
  for (const [kind, count] of Object.entries(counts) as [Reaction, number][]) {
    const mine = Math.min(count, ours[kind] ?? 0);
    ours[kind] = (ours[kind] ?? 0) - mine;
    total += count - mine;
    // A thousand claps look the same as a dozen.
    const shown = Math.min(count - mine, MOST_FROM_ONE_MESSAGE);
    for (let i = 0; i < shown; i++) others.push(float(kind, 0.9));
  }
  if (total === 0 || document.hidden) return;
  useCheers.setState(({ floating }) => ({
    floating: [...floating, ...others].slice(-MOST_ON_SCREEN),
    burst: { count: total },
  }));
});
