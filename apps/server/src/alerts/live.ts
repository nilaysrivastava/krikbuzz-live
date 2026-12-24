import {
  currentInnings,
  formatOvers,
  howOut,
  playerById,
  resultText,
  teamById,
} from '@krikbuzz/engine';
import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from '../db/client.ts';
import type { PlayedBall } from '../simulator/play-ball.ts';
import type { Alert, Push } from './push.ts';
import { devicesFor, endAlerts, forgetDevices } from './store.ts';

/** One tag for all of them, so a fan has at most one alert from us on their screen. */
const TAG = 'match';
const AT_ONCE = 50;

export const WELCOME: Alert = {
  title: 'Wicket alerts are on',
  body: 'You will hear about every wicket until this match ends.',
  tag: TAG,
};

/**
 * Called by the leader after every ball. Tells fans about a wicket, or the result.
 *
 * Only the server that stored the ball calls this, so nobody is told twice. It runs beside the
 * match, never in its way. If the server stops half-way, some fans miss that alert. We accept that,
 * because old news of a wicket is worse than none.
 */
export async function sendAlerts(
  sql: Sql,
  push: Push,
  log: FastifyBaseLogger,
  played: PlayedBall,
): Promise<void> {
  const alert = alertFor(played);
  if (!alert) return;
  const { id: matchId, runNo } = played.match;
  try {
    const devices = await devicesFor(sql, matchId, runNo);
    // Before sending, so that alerts asked for from now on belong to the next match.
    if (played.matchEnded) await endAlerts(sql, matchId, runNo);

    const count = { sent: 0, gone: 0, failed: 0 };
    for (let start = 0; start < devices.length; start += AT_ONCE) {
      const gone: string[] = [];
      await Promise.all(
        devices.slice(start, start + AT_ONCE).map(async (device) => {
          const delivery = await push.send(device, alert);
          count[delivery] += 1;
          if (delivery === 'gone') gone.push(device.endpoint);
        }),
      );
      await forgetDevices(sql, gone);
    }
    if (devices.length > 0) log.info({ matchId, seq: played.ball.seq, ...count }, 'Alerts sent');
  } catch (err) {
    log.error({ err, matchId, seq: played.ball.seq }, 'Alerts failed');
  }
}

export function alertFor({ ball, state, matchEnded }: PlayedBall): Alert | null {
  const innings = currentInnings(state);
  const score = `${teamById(innings.battingTeamId).name} ${innings.runs}/${innings.wickets}`;
  if (matchEnded) {
    return {
      title: resultText(state) ?? 'The match is over',
      body: `${score}. Alerts are off now. Turn them on again for the next match.`,
      tag: TAG,
    };
  }
  if (!ball.playerOutId) return null;
  // The last wicket of the first innings has already moved the match on to the second.
  const batting = state.innings[ball.innings - 1] ?? innings;
  const line = batting.batters[ball.playerOutId];
  if (!line?.out) return null;
  const team = teamById(batting.battingTeamId).name;
  return {
    title: `Wicket! ${playerById(ball.playerOutId).name} ${line.runs} (${line.balls})`,
    body: `${howOut(line.out)}. ${team} ${batting.runs}/${batting.wickets} after ${formatOvers(batting.legalBalls)} overs.`,
    tag: TAG,
  };
}
