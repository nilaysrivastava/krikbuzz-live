import { create } from 'zustand';
import type { Ball } from './match.ts';

interface ReelStore {
  /** The balls being replayed. Null when the player is closed. */
  balls: Ball[] | null;
  play: (balls: Ball[]) => void;
  close: () => void;
}

/** What the replay player is showing. Any part of the page can start it. */
export const useReel = create<ReelStore>()((set) => ({
  balls: null,
  play: (balls) => balls.length > 0 && set({ balls }),
  close: () => set({ balls: null }),
}));
