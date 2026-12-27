import { create } from 'zustand';
import { useLive } from './live.ts';
import type { Ball } from './match.ts';

interface WhatIfStore {
  /** The match up to and including the ball in question. Null when nobody is asking. */
  moment: { balls: Ball[]; overs: number } | null;
  ask: (ball: Ball) => void;
  close: () => void;
}

/** The ball a fan wants to change. Kept as it was, because the match goes on meanwhile. */
export const useWhatIf = create<WhatIfStore>()((set) => ({
  moment: null,
  ask: (ball) => {
    const { view, info } = useLive.getState();
    const index = view?.balls.findIndex(({ seq }) => seq === ball.seq) ?? -1;
    if (!view || index < 0) return;
    const balls = view.balls.slice(0, index + 1);
    set({ moment: { balls, overs: info?.oversPerInnings ?? 20 } });
  },
  close: () => set({ moment: null }),
}));
