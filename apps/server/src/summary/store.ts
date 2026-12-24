import type { Queryable } from '../db/client.ts';
import type { Highlight } from './highlights.ts';

export interface InningsSummary {
  matchId: string;
  /** Which time through a looping match this is about. */
  run: number;
  innings: 1 | 2;
  headline: string;
  highlights: Highlight[];
  writtenBy: 'code' | 'ai';
}

/** Matches kept, counting back from the newest. Enough for a page to show the one just finished. */
const KEEP_RUNS = 10;

/** Saves a summary. Saving the same innings again replaces the wording, never adds a second one. */
export async function saveSummary(sql: Queryable, summary: InningsSummary): Promise<void> {
  const { matchId, run, innings, headline, highlights, writtenBy } = summary;
  await sql`
    insert into innings_summaries (match_id, run_no, innings, headline, highlights, written_by)
    values (${matchId}, ${run}, ${innings}, ${headline},
            ${JSON.stringify(highlights)}::text::jsonb, ${writtenBy})
    on conflict (match_id, run_no, innings) do update set
      headline = excluded.headline,
      highlights = excluded.highlights,
      written_by = excluded.written_by`;
  await sql`
    delete from innings_summaries where match_id = ${matchId} and run_no <= ${run - KEEP_RUNS}`;
}

/** The newest first. */
export async function latestSummaries(sql: Queryable, matchId: string): Promise<InningsSummary[]> {
  return sql<InningsSummary[]>`
    select match_id, run_no as run, innings, headline, highlights, written_by
    from innings_summaries
    where match_id = ${matchId}
    order by run_no desc, innings desc
    limit 4`;
}
