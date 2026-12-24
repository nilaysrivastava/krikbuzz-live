import { teamById } from '@krikbuzz/engine';
import { create } from 'zustand';
import type { ChatMessage } from '../../../server/src/chat/store.ts';
import type { Standing } from '../../../server/src/predictions/store.ts';
import { shotTiming } from '../ground/timing.ts';
import { api, messageOf } from './api.ts';
import { type ConnectionStatus, LiveConnection } from './connection.ts';
import { addBall, type Ball, type MatchView } from './match.ts';

const MATCH_ID = 'demo';

interface MatchInfo {
  title: string;
  venue: string;
  oversPerInnings: number;
}
export interface OverResult {
  run: number;
  innings: number;
  over: number;
  runs: number;
  bucket: string;
}

interface LiveStore {
  info: MatchInfo | null;
  error: string | null;
  status: ConnectionStatus;
  /** What the page shows. A live ball appears here only once it has reached the end of its shot. */
  view: MatchView | null;
  /** The match including a ball still in the air. The server has already moved on to this. */
  newest: MatchView | null;
  /** The ball now being drawn on the ground. */
  inPlay: Ball | null;
  lastOver: OverResult | null;
  load: () => Promise<void>;
}

export const useLive = create<LiveStore>()((set, get) => ({
  info: null,
  error: null,
  status: 'connecting',
  view: null,
  newest: null,
  inPlay: null,
  lastOver: null,
  load: async () => {
    set({ error: null });
    try {
      const { match } = await api<{ match: MatchInfo }>('GET', `/matches/${MATCH_ID}`);
      set({ info: match });
      if (get().status !== 'live') connection.start();
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },
}));

/** Chat and the leaderboard arrive on the same socket, so their stores listen here. */
export const liveEvents = new EventTarget();
export type LiveEventMap = {
  chat: ChatMessage;
  leaderboard: { leaderboard: Standing[] };
  over: OverResult;
};
export function onLive<K extends keyof LiveEventMap>(
  type: K,
  handler: (detail: LiveEventMap[K]) => void,
): () => void {
  const listener = (event: Event) => handler((event as CustomEvent).detail);
  liveEvents.addEventListener(type, listener);
  return () => liveEvents.removeEventListener(type, listener);
}

/** The match as we know it. Ahead of what is shown by the length of one shot. */
let latest: MatchView | null = null;
/** Balls up to here are a replay, so they are not animated. */
let replayUntil = 0;

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

function show(view: MatchView): void {
  const shown = useLive.getState().view;
  // A slow six must not overwrite a newer ball.
  if (shown && shown.run === view.run && shown.lastSeq > view.lastSeq) return;
  const team = teamById(view.state.innings.at(-1)?.battingTeamId ?? 'comets');
  document.documentElement.style.setProperty('--team', team.color);
  useLive.setState({ view });
}

function onBall(ball: Ball): void {
  const overs = useLive.getState().info?.oversPerInnings ?? 20;
  const next = addBall(latest, ball, overs);
  if (next === 'duplicate') return;
  if (next === 'broken') {
    // Never show a score we cannot vouch for. Fetch the whole match again.
    latest = null;
    connection.reconnect();
    return;
  }
  latest = next;
  if (ball.seq < replayUntil) return;
  if (ball.seq === replayUntil || document.hidden || calm.matches) {
    useLive.setState({ newest: next, inPlay: null });
    show(next);
    return;
  }
  useLive.setState({ newest: next, inPlay: ball });
  // The numbers change when the ball gets there, not when the message does.
  setTimeout(() => show(next), shotTiming(ball).lands);
}

const connection = new LiveConnection({
  matchId: MATCH_ID,
  since: () => latest?.lastSeq ?? 0,
  onStatus: (status) => useLive.setState({ status }),
  onMessage: (message) => {
    switch (message.type) {
      case 'hello':
        // The server is behind what we have, so its history was reset. Start afresh.
        if (latest && message.from < latest.lastSeq) latest = null;
        replayUntil = message.lastSeq;
        return;
      case 'gap':
        latest = null;
        return;
      case 'ball':
        return onBall(message);
      case 'over':
        useLive.setState({ lastOver: message });
    }
    liveEvents.dispatchEvent(new CustomEvent(message.type, { detail: message }));
  },
});
