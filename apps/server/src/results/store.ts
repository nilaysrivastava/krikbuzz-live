import { type MatchState, playerFigures, playerOfMatch, resultText } from '@krikbuzz/engine';
import type { Queryable, Sql } from '../db/client.ts';
import { findMatch, replay } from '../matches/store.ts';

interface UnkeptRun {
  run: number;
  firstSeq: number;
  lastSeq: number;
  battingFirstId: string;
  finishedAt: Date;
  /** The total stored with the last ball, to check our own sums against. */
  scoreRuns: number;
}

/**
 * Keeps the scorecard of every match that has finished and is not kept yet. Returns how many.
 *
 * It looks for them itself instead of being told, so a match that ended just as a server crashed is
 * picked up by the next one. Safe to repeat, and safe on two servers at once.
 */
export async function keepFinished(sql: Sql, matchId: string): Promise<number> {
  const match = await findMatch(sql, matchId);
  if (!match) return 0;
  const runs = await sql<UnkeptRun[]>`
    select b.run_no as run, min(b.seq) as first_seq, max(b.seq) as last_seq,
           (array_agg(p.team_id order by b.seq))[1] as batting_first_id,
           max(b.created_at) as finished_at,
           (array_agg(b.score_runs order by b.seq desc))[1] as score_runs
    from balls b join players p on p.id = b.striker_id
    where b.match_id = ${matchId} and not exists (
      select 1 from finished_matches f where f.match_id = b.match_id and f.run_no = b.run_no)
    group by b.run_no
    -- Only runs we still have from the first ball. Older ones may be half cleared.
    having min((b.innings, b.over_no, b.ball_no)) = (1::smallint, 0::smallint, 1::smallint)
    order by b.run_no`;

  let kept = 0;
  for (const { run, firstSeq, lastSeq, battingFirstId, finishedAt, scoreRuns } of runs) {
    const played = { ...match, runNo: run, runFirstSeq: firstSeq, lastSeq, battingFirstId };
    const state = (await replay(sql, played))?.state;
    if (state?.status !== 'complete' || state.innings.at(-1)?.runs !== scoreRuns) continue;
    if (await save(sql, matchId, run, state, finishedAt)) kept += 1;
  }
  return kept;
}

async function save(
  sql: Sql,
  matchId: string,
  run: number,
  state: MatchState,
  finishedAt: Date,
): Promise<boolean> {
  const winnerId = state.result?.kind === 'won' ? state.result.winnerTeamId : null;
  return sql.begin(async (tx) => {
    const { count } = await tx`
      insert into finished_matches
        (match_id, run_no, result, winner_id, player_of_match_id, finished_at, state)
      values (${matchId}, ${run}, ${resultText(state) ?? ''}, ${winnerId}, ${playerOfMatch(state)},
              ${finishedAt}, ${JSON.stringify(state)}::text::jsonb)
      on conflict do nothing`;
    if (count === 0) return false; // Another server was quicker.
    const rows = playerFigures(state).map(({ playerId, batting, bowling }) => ({
      matchId,
      runNo: run,
      playerId,
      runs: batting?.runs ?? null,
      ballsFaced: batting?.balls ?? null,
      fours: batting?.fours ?? null,
      sixes: batting?.sixes ?? null,
      ballsBowled: bowling?.legalBalls ?? null,
      conceded: bowling?.runs ?? null,
      wickets: bowling?.wickets ?? null,
    }));
    await tx`insert into player_figures ${tx(rows)}`;
    return true;
  });
}

export interface FinishedMatch {
  run: number;
  result: string;
  winnerId: string | null;
  playerOfMatchId: string;
  finishedAt: string;
  innings: { teamId: string; runs: number; wickets: number; legalBalls: number }[];
}

/** Finished matches, newest first. Pass `before` to page back through older ones. */
export async function finishedMatches(
  sql: Queryable,
  matchId: string,
  { before, limit }: { before: number | null; limit: number },
): Promise<FinishedMatch[]> {
  return sql<FinishedMatch[]>`
    select f.run_no as run, f.result, f.winner_id, f.player_of_match_id, f.finished_at,
           (select jsonb_agg(jsonb_build_object(
              'teamId', i -> 'battingTeamId', 'runs', i -> 'runs',
              'wickets', i -> 'wickets', 'legalBalls', i -> 'legalBalls') order by i -> 'number')
            from jsonb_array_elements(f.state -> 'innings') i) as innings
    from finished_matches f
    where f.match_id = ${matchId} and (${before}::int is null or f.run_no < ${before}::int)
    order by f.run_no desc
    limit ${limit}`;
}

export async function finishedState(
  sql: Queryable,
  matchId: string,
  run: number,
): Promise<MatchState | null> {
  const [row] = await sql<{ state: MatchState }[]>`
    select state from finished_matches where match_id = ${matchId} and run_no = ${run}`;
  return row?.state ?? null;
}
