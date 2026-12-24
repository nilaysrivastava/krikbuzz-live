import { teamById } from '@krikbuzz/engine';
import { create } from 'zustand';
import type { ChatMessage } from '../../../server/src/chat/store.ts';
import type { Standing } from '../../../server/src/predictions/store.ts';
import { shotTiming } from '../ground/timing.ts';
import { api, messageOf } from './api.ts';
import { type ConnectionStatus, LiveConnection } from './connection.ts';
import { addBall, type Ball, type MatchView } from './match.ts';
import { readSavedMatch, saveMatch } from './saved.ts';

const MATCH_ID = 'demo';
/** How long to wait for the server before showing the match saved on this device. */
const PATIENCE_MS = 2_500;
/** After this long away, start the current match afresh instead of replaying everything since. */
const LONG_AWAY_MS = 5 * 60_000;

interface MatchInfo {
  run: number;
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
    const saved = get().view ? null : readSavedMatch();
    const slow = setTimeout(async () => startFrom(await saved), PATIENCE_MS);
    try {
      const { match } = await api<{ match: MatchInfo }>('GET', `/matches/${MATCH_ID}`);
      set({ info: match });
      // A saved match that is still being played saves downloading its earlier balls again.
      const view = await saved;
      if (view?.run === match.run) startFrom(view);
      connection.start();
    } catch (error) {
      startFrom(await saved);
      // With a match to show, keep trying in the background. Otherwise, say what is wrong.
      if (get().view) connection.start();
      else set({ error: messageOf(error) });
    } finally {
      clearTimeout(slow);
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

/** Runs when the connection comes back, to fetch the things that are not replayed like balls are. */
export function onReturn(handler: () => void): void {
  useLive.subscribe((now, before) => {
    const wasAway = before.status === 'reconnecting' || before.status === 'offline';
    if (now.status === 'live' && wasAway) handler();
  });
}

/** The match as we know it. Ahead of what is shown by the length of one shot. */
let latest: MatchView | null = null;
/** Balls up to here are a replay, so they are not animated. */
let replayUntil = 0;

function startFrom(saved: MatchView | null): void {
  if (!saved || latest) return;
  latest = saved;
  useLive.setState({ newest: saved });
  show(saved);
}

/** The last ball we have, which is where the server should carry on from. */
function resumeFrom(): number {
  const last = latest?.balls.at(-1);
  if (!last) return 0;
  if (Date.now() - Date.parse(last.at) < LONG_AWAY_MS) return last.seq;
  latest = null;
  return 0;
}

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

function show(view: MatchView): void {
  const { view: shown, info } = useLive.getState();
  // A slow six must not overwrite a newer ball.
  if (shown && shown.run === view.run && shown.lastSeq > view.lastSeq) return;
  const team = teamById(view.state.innings.at(-1)?.battingTeamId ?? 'comets');
  document.documentElement.style.setProperty('--team', team.color);
  useLive.setState({ view });
  if (info) saveMatch(view, info.oversPerInnings);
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
  since: resumeFrom,
  onStatus: (status) => useLive.setState({ status }),
  onMessage: (message) => {
    switch (message.type) {
      case 'hello':
        // The server is behind what we have, so its history was reset. Start afresh.
        if (latest && message.from < latest.lastSeq) latest = null;
        replayUntil = message.lastSeq;
        // The page was opened offline, so it has not had these yet.
        if (!useLive.getState().info) void useLive.getState().load();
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

function saveNow(): void {
  // The newest, not the one on show: a ball in the air has still been bowled.
  const { newest, info } = useLive.getState();
  if (newest && info) saveMatch(newest, info.oversPerInnings, true);
}
// Phones close a hidden page without warning, so save when it is hidden, not when it closes.
document.addEventListener('visibilitychange', () => document.hidden && saveNow());
// This may be the last ball for a while.
useLive.subscribe((now, before) => {
  if (before.status === 'live' && now.status !== 'live') saveNow();
});
