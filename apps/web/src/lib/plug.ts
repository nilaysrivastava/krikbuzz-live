import { create } from 'zustand';
import { api } from './api.ts';
import { cutConnection, onLive, useLive } from './live.ts';
import type { Ball } from './match.ts';
import { MATCH_PATH } from './which.ts';

export const CUT_MS = 10_000;
/** A fan's own network can really be slow. After this long, say so instead of waiting for ever. */
const GIVE_UP_MS = 20_000;

interface PlugStore {
  stage: 'ready' | 'cut' | 'returning' | 'done' | 'failed';
  /** The last ball we had when the connection was cut. */
  had: number;
  /** When the connection comes back. */
  until: number;
  /** The server's newest ball when it let us back in. */
  upTo: number;
  arrived: Ball[];
  /** From the end of the cut until the last missing ball was here. */
  tookMs: number;
  /** Whether the API, asked separately, lists the very same balls. Null while we wait for it. */
  agrees: boolean | null;
  pull: () => void;
}

/** Lets a fan cut their own live connection, and keeps count of what comes back. */
export const usePlug = create<PlugStore>()((set, get) => ({
  stage: 'ready',
  had: 0,
  until: 0,
  upTo: 0,
  arrived: [],
  tookMs: 0,
  agrees: null,
  pull: () => {
    const { stage } = get();
    const had = useLive.getState().newest?.lastSeq;
    if (!had || stage === 'cut' || stage === 'returning') return;
    const until = Date.now() + CUT_MS;
    set({ stage: 'cut', had, until, upTo: 0, arrived: [], tookMs: 0, agrees: null });
    cutConnection(CUT_MS);
    setTimeout(() => {
      const now = get();
      if (now.until === until && now.stage !== 'done') set({ stage: 'failed' });
    }, CUT_MS + GIVE_UP_MS);
  },
}));

onLive('hello', ({ lastSeq }) => {
  const { stage, had } = usePlug.getState();
  // It can come twice, if the first try to return breaks off as well.
  if (stage !== 'cut' && stage !== 'returning') return;
  usePlug.setState({ stage: 'returning', upTo: lastSeq });
  if (lastSeq <= had) finish();
});

onLive('replayed', (ball) => {
  const { stage, arrived, had, upTo } = usePlug.getState();
  if (stage !== 'returning' || ball.seq <= had) return;
  usePlug.setState({ arrived: [...arrived, ball] });
  if (ball.seq >= upTo) finish();
});

function finish(): void {
  const { until, had, upTo, arrived } = usePlug.getState();
  usePlug.setState({ stage: 'done', tookMs: Math.max(0, Date.now() - until) });
  // A second opinion, from the part of the server that has nothing to do with live connections.
  api<{ balls: Ball[] }>('GET', `${MATCH_PATH}/balls?since=${had}`).then(
    ({ balls }) => {
      const list = (some: Ball[]) => some.map(({ seq, symbol }) => `${seq}${symbol}`).join();
      const same = list(balls.filter(({ seq }) => seq <= upTo)) === list(arrived);
      if (usePlug.getState().until === until) usePlug.setState({ agrees: same });
    },
    () => {}, // Then we simply do not claim it.
  );
}
