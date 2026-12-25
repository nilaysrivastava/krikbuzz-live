import type { MatchState } from '@krikbuzz/engine';
import { create } from 'zustand';
import type { Season } from '../../../server/src/results/records.ts';
import type { FinishedMatch } from '../../../server/src/results/store.ts';
import { api, messageOf } from './api.ts';
import { onLive, onReturn } from './live.ts';
import { MATCH_PATH } from './which.ts';

export type { FinishedMatch, Season };

interface ResultsStore {
  season: Season | null;
  results: FinishedMatch[] | null;
  more: boolean;
  error: string | null;
  load: () => Promise<void>;
  loadOlder: () => Promise<void>;
}
type Page = { results: FinishedMatch[]; more: boolean };

export const useResults = create<ResultsStore>()((set, get) => ({
  season: null,
  results: null,
  more: false,
  error: null,
  load: async () => {
    set({ error: null });
    try {
      const [{ season }, { results, more }] = await Promise.all([
        api<{ season: Season }>('GET', `${MATCH_PATH}/season`),
        api<Page>('GET', `${MATCH_PATH}/results`),
      ]);
      set({ season, results, more });
    } catch (error) {
      if (!get().results) set({ error: messageOf(error) });
    }
  },
  loadOlder: async () => {
    const { results } = get();
    const oldest = results?.at(-1)?.run;
    if (!oldest) return;
    const page = await api<Page>('GET', `${MATCH_PATH}/results?before=${oldest}`);
    // A match may have ended while we asked, which starts the list again.
    if (get().results?.at(-1)?.run !== oldest) return;
    set({ results: [...(get().results ?? []), ...page.results], more: page.more });
  },
}));

export async function finishedCard(run: number): Promise<MatchState> {
  return (await api<{ state: MatchState }>('GET', `${MATCH_PATH}/results/${run}`)).state;
}

/** Only once someone has looked. Otherwise every page would ask at the same moment for nothing. */
const refresh = () => {
  if (useResults.getState().results) void useResults.getState().load();
};
onLive('result', refresh);
onReturn(refresh);
