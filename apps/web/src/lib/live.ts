import { teamById } from '@krikbuzz/engine';
import { create } from 'zustand';
import type { ChatMessage } from '../../../server/src/chat/store.ts';
import type { Standing } from '../../../server/src/predictions/store.ts';
import type { ReactionCounts } from '../../../server/src/reactions/routes.ts';
import type { InningsSummary } from '../../../server/src/summary/store.ts';
import { shotTiming } from '../ground/timing.ts';
import { api, messageOf } from './api.ts';
import { type ConnectionStatus, LiveConnection } from './connection.ts';
import { addBall, type Ball, type MatchView } from './match.ts';
import { readSavedMatch, rebuild, saveMatch } from './saved.ts';
import { matchSoFar } from './so-far.ts';
import { MATCH_ID, MATCH_PATH } from './which.ts';

/** How long to wait for the server before showing the match saved on this device. */
const PATIENCE_MS = 2_500;
/** After this long away, start the current match afresh instead of replaying everything since. */
const LONG_AWAY_MS = 5 * 60_000;

interface MatchInfo {
  run: number;
  status: 'scheduled' | 'live' | 'completed';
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
  /** Lines from the model that came after their ball, by the ball's seq. */
  lines: Record<number, string>;
  /** Fans watching right now, on every server. Null until we are told. */
  watching: number | null;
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
  lines: {},
  watching: null,
  load: async () => {
    set({ error: null });
    const saved = get().view ? null : readSavedMatch();
    const soFar = get().view ? null : matchSoFar();
    const slow = setTimeout(async () => startFrom(await saved), PATIENCE_MS);
    try {
      const { match } = await api<{ match: MatchInfo }>('GET', MATCH_PATH);
      set({ info: match });
      // A saved match that is still being played is quickest. Otherwise take all of it in one answer,
      // which is an eighth of what the live connection would send for the same balls.
      const view = await saved;
      if (view?.run === match.run) startFrom(view);
      else {
        const balls = await soFar;
        // The scorecard is worked out again from the balls, which also checks them.
        if (balls) startFrom(rebuild({ oversPerInnings: match.oversPerInnings, balls }));
      }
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
  summary: InningsSummary;
  'chat-removed': { messageId: string };
  result: { run: number };
  reactions: { counts: ReactionCounts };
  /** Every new ball as it arrives, before anything is done with it. Not those being replayed. */
  ball: Ball;
  /** A ball we missed, sent again after we came back. */
  replayed: Ball;
  /** The server has let us in. `lastSeq` is its newest ball, and everything up to it follows. */
  hello: { from: number; lastSeq: number };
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
  if (info) saveMatch(withLines(view), info.oversPerInnings);
}

/** About one match of balls. */
const KEEP_LINES = 300;
function addLine(seq: number, text: string): void {
  const kept = Object.entries(useLive.getState().lines).slice(-KEEP_LINES);
  useLive.setState({ lines: { ...Object.fromEntries(kept), [seq]: text } });
}

/** Puts late lines on their balls, for the copy saved on the device. */
function withLines(view: MatchView): MatchView {
  const { lines } = useLive.getState();
  const balls = view.balls.map((ball) => {
    const commentary = lines[ball.seq];
    return commentary ? { ...ball, commentary, commentaryBy: 'ai' as const } : ball;
  });
  return { ...view, balls };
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
  // The demo never stops. Any other match can be over, or not have begun.
  expectsBalls: () => MATCH_ID === 'demo' || latest?.state.status === 'live',
  onStatus: (status) => useLive.setState({ status }),
  onMessage: (message) => {
    switch (message.type) {
      case 'hello':
        // The server is behind what we have, so its history was reset. Start afresh.
        if (latest && message.from < latest.lastSeq) latest = null;
        replayUntil = message.lastSeq;
        if (message.watching) useLive.setState({ watching: message.watching });
        // The page was opened offline, so it has not had these yet.
        if (!useLive.getState().info) void useLive.getState().load();
        break;
      case 'gap':
        latest = null;
        return;
      case 'ball':
        liveEvents.dispatchEvent(
          new CustomEvent(message.seq > replayUntil ? 'ball' : 'replayed', { detail: message }),
        );
        return onBall(message);
      case 'commentary':
        return addLine(message.ballSeq, message.text);
      case 'watching':
        useLive.setState({ watching: message.count });
        return;
      case 'over':
        useLive.setState({ lastOver: message });
    }
    liveEvents.dispatchEvent(new CustomEvent(message.type, { detail: message }));
  },
});

/** For the page about how the app works, where fans can see what a lost signal does. */
export const cutConnection = (ms: number): void => connection.cut(ms);

function saveNow(): void {
  // The newest, not the one on show: a ball in the air has still been bowled.
  const { newest, info } = useLive.getState();
  if (newest && info) saveMatch(withLines(newest), info.oversPerInnings, true);
}
// Phones close a hidden page without warning, so save when it is hidden, not when it closes.
document.addEventListener('visibilitychange', () => document.hidden && saveNow());
// This may be the last ball for a while.
useLive.subscribe((now, before) => {
  if (before.status === 'live' && now.status !== 'live') saveNow();
});
