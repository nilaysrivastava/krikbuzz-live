import type { Bucket } from '@krikbuzz/engine';
import { create } from 'zustand';
import type { PredictionRow, Standing } from '../../../server/src/predictions/store.ts';
import { api, messageOf } from './api.ts';
import { onLive, onReturn } from './live.ts';
import { useSession } from './session.ts';
import { MATCH_PATH } from './which.ts';

export type Scope = 'all' | 'match';

interface PredictionStore {
  mine: PredictionRow[];
  scope: Scope;
  board: Standing[] | null;
  boardError: string | null;
  /** The newest of the fan's own predictions to be scored, for the celebration. */
  settled: PredictionRow | null;
  loadMine: () => Promise<void>;
  loadBoard: (scope?: Scope) => Promise<void>;
  predict: (guess: { innings: number; over: number; bucket: Bucket }) => Promise<void>;
}

const same = (a: PredictionRow, b: PredictionRow) =>
  a.run === b.run && a.innings === b.innings && a.over === b.over;

export const usePredictions = create<PredictionStore>()((set, get) => ({
  mine: [],
  scope: 'all',
  board: null,
  boardError: null,
  settled: null,
  loadMine: async () => {
    if (!useSession.getState().user) return set({ mine: [], settled: null });
    const before = get().mine;
    const { predictions } = await api<{ predictions: PredictionRow[] }>(
      'GET',
      `${MATCH_PATH}/predictions`,
    );
    const settled = predictions.find(
      (now) =>
        now.status !== 'open' && before.some((was) => was.status === 'open' && same(was, now)),
    );
    set({ mine: predictions, ...(settled && { settled }) });
  },
  loadBoard: async (scope = get().scope) => {
    set({ scope, boardError: null, ...(scope !== get().scope && { board: null }) });
    try {
      const { leaderboard } = await api<{ leaderboard: Standing[] }>(
        'GET',
        `${MATCH_PATH}/leaderboard?scope=${scope}`,
      );
      if (get().scope === scope) set({ board: leaderboard });
    } catch (error) {
      set({ boardError: messageOf(error) });
    }
  },
  predict: async (guess) => {
    const { prediction } = await api<{ prediction: PredictionRow }>(
      'POST',
      `${MATCH_PATH}/predictions`,
      guess,
    );
    set({ mine: [prediction, ...get().mine], settled: null });
  },
}));

const waitingFor = () => usePredictions.getState().mine.some((p) => p.status === 'open');
onLive('over', () => {
  if (waitingFor())
    void usePredictions
      .getState()
      .loadMine()
      .catch(() => {});
});
// Sent after an over's predictions are scored, so this is when our own result is ready.
onLive('leaderboard', () => {
  const { loadBoard, loadMine } = usePredictions.getState();
  void loadBoard();
  if (waitingFor()) void loadMine().catch(() => {});
});
onReturn(() => {
  const { loadBoard, loadMine } = usePredictions.getState();
  void loadBoard();
  void loadMine().catch(() => {});
});
useSession.subscribe((now, before) => {
  if (now.user?.id !== before.user?.id)
    void usePredictions
      .getState()
      .loadMine()
      .catch(() => {});
});
