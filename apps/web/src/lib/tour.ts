import { create } from 'zustand';

const SEEN = 'tour';

interface TourStore {
  /** Which stop we are at, from 0. Null when nobody is on the tour. */
  at: number | null;
  /** Whether to offer it: only until it was taken or turned down once on this device. */
  offered: boolean;
  go: (at: number) => void;
  end: () => void;
}

export const useTour = create<TourStore>()((set) => ({
  at: null,
  offered: !wasSeen(),
  go: (at) => set({ at }),
  end: () => {
    set({ at: null, offered: false });
    try {
      localStorage.setItem(SEEN, 'yes');
    } catch {
      // Storage is blocked, so we will offer it again next time.
    }
  },
}));

function wasSeen(): boolean {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return false;
  }
}
