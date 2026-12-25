import type { Queryable } from '../db/client.ts';

/** One line of a table of records. `value` decides the order, and `detail` puts it in context. */
export interface RecordLine {
  playerId: string;
  value: string;
  detail: string;
  /** From 0 to 1, against the best in the same table. For drawing a bar. */
  share: number;
}

export interface Season {
  played: number;
  tied: number;
  wins: Record<string, number>;
  tables: { id: string; label: string; lines: RecordLine[] }[];
}

const LINES = 5;

interface Totals {
  playerId: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  ballsBowled: number;
  conceded: number;
  wickets: number;
}
interface Batted {
  playerId: string;
  run: number;
  runs: number;
  ballsFaced: number;
}
interface Bowled {
  playerId: string;
  run: number;
  wickets: number;
  conceded: number;
}

/** Everything the season page shows apart from the list of results. */
async function readSeason(sql: Queryable, matchId: string): Promise<Season> {
  const [results, totals, scores, spells] = await Promise.all([
    sql<{ winnerId: string | null; count: number }[]>`
      select winner_id, count(*)::int as count from finished_matches
      where match_id = ${matchId} group by winner_id`,
    sql<Totals[]>`
      select player_id,
             coalesce(sum(runs), 0)::int as runs, coalesce(sum(balls_faced), 0)::int as balls_faced,
             coalesce(sum(fours), 0)::int as fours, coalesce(sum(sixes), 0)::int as sixes,
             coalesce(sum(balls_bowled), 0)::int as balls_bowled,
             coalesce(sum(conceded), 0)::int as conceded, coalesce(sum(wickets), 0)::int as wickets
      from player_figures where match_id = ${matchId} group by player_id`,
    sql<Batted[]>`
      select player_id, run_no as run, runs, balls_faced from player_figures
      where match_id = ${matchId} and runs > 0
      order by runs desc, balls_faced, run_no limit ${LINES}`,
    sql<Bowled[]>`
      select player_id, run_no as run, wickets, conceded from player_figures
      where match_id = ${matchId} and wickets > 0
      order by wickets desc, conceded, run_no limit ${LINES}`,
  ]);

  const top = (of: (one: Totals) => number, detail: (one: Totals) => string): RecordLine[] => {
    const sorted = totals.filter((one) => of(one) > 0).sort((a, b) => of(b) - of(a));
    const best = sorted[0] ? of(sorted[0]) : 1;
    return sorted.slice(0, LINES).map((one) => ({
      playerId: one.playerId,
      value: of(one).toLocaleString('en-IN'),
      detail: detail(one),
      share: of(one) / best,
    }));
  };
  const per = (runs: number, balls: number, unit: number) =>
    balls === 0 ? '0.0' : ((runs * unit) / balls).toFixed(1);

  const wins: Record<string, number> = {};
  for (const { winnerId, count } of results) if (winnerId) wins[winnerId] = count;
  return {
    played: results.reduce((sum, { count }) => sum + count, 0),
    tied: results.find(({ winnerId }) => winnerId === null)?.count ?? 0,
    wins,
    tables: [
      {
        id: 'runs',
        label: 'Most runs',
        lines: top(
          ({ runs }) => runs,
          ({ runs, ballsFaced }) => `Strike rate ${per(runs, ballsFaced, 100)}`,
        ),
      },
      {
        id: 'wickets',
        label: 'Most wickets',
        lines: top(
          ({ wickets }) => wickets,
          ({ conceded, ballsBowled }) => `${per(conceded, ballsBowled, 6)} runs an over`,
        ),
      },
      {
        id: 'sixes',
        label: 'Most sixes',
        lines: top(
          ({ sixes }) => sixes,
          ({ fours }) => `And ${fours.toLocaleString('en-IN')} fours`,
        ),
      },
      {
        id: 'innings',
        label: 'Best innings',
        lines: scores.map(({ playerId, run, runs, ballsFaced }) => ({
          playerId,
          value: String(runs),
          detail: `${ballsFaced} balls, match ${run}`,
          share: runs / (scores[0]?.runs || 1),
        })),
      },
      {
        id: 'bowling',
        label: 'Best bowling',
        lines: spells.map(({ playerId, run, wickets, conceded }) => ({
          playerId,
          value: `${wickets}/${conceded}`,
          detail: `Match ${run}`,
          share: wickets / (spells[0]?.wickets || 1),
        })),
      },
    ],
  };
}

/**
 * Works the season out once per finished match, however many fans ask. It only changes when a match
 * ends, which is every ten minutes or so.
 */
export class SeasonReader {
  private readonly sql: Queryable;
  private readonly known = new Map<string, { lastRun: number; season: Promise<Season> }>();

  constructor(sql: Queryable) {
    this.sql = sql;
  }

  async read(matchId: string): Promise<Season> {
    const [newest] = await this.sql<{ lastRun: number | null }[]>`
      select max(run_no) as last_run from finished_matches where match_id = ${matchId}`;
    const lastRun = newest?.lastRun ?? 0;
    const known = this.known.get(matchId);
    if (known?.lastRun === lastRun) return known.season;
    const season = readSeason(this.sql, matchId);
    this.known.set(matchId, { lastRun, season });
    // A failure must not be remembered as the answer.
    season.catch(() => this.known.delete(matchId));
    return season;
  }
}
