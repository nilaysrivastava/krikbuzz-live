import { create } from 'zustand';
import type { InningsSummary } from '../../../server/src/summary/store.ts';
import { api } from './api.ts';
import { onLive, onReturn } from './live.ts';
import { MATCH_PATH } from './which.ts';

export type { InningsSummary };

interface SummaryStore {
  latest: InningsSummary | null;
  /** True if it came while the page was open, so it is news. */
  isNews: boolean;
  load: () => Promise<void>;
}

/** Whether one is at least as recent as the other. The same innings again means better wording. */
const asNew = (one: InningsSummary, other: InningsSummary | null) =>
  !other || one.run > other.run || (one.run === other.run && one.innings >= other.innings);

export const useSummary = create<SummaryStore>()((set, get) => ({
  latest: null,
  isNews: false,
  load: async () => {
    try {
      const { summaries } = await api<{ summaries: InningsSummary[] }>(
        'GET',
        `${MATCH_PATH}/summaries`,
      );
      const [newest] = summaries;
      if (newest && asNew(newest, get().latest)) set({ latest: newest });
    } catch {
      // Highlights are a bonus. If they do not load, the page is complete without them.
    }
  },
}));

onLive('summary', (summary) => {
  if (asNew(summary, useSummary.getState().latest)) {
    useSummary.setState({ latest: summary, isNews: true });
  }
});
onReturn(() => void useSummary.getState().load());
