import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Ai } from '../ai/ai.ts';
import { problemWithProse } from '../ai/prose.ts';
import { noteRefusal } from '../ai/refusals.ts';
import { fill } from '../commentary/lines.ts';
import type { Sql } from '../db/client.ts';
import type { Bus } from '../live/bus.ts';
import { ballsAfter } from '../matches/store.ts';
import type { PlayedBall } from '../simulator/play-ball.ts';
import { type Draft, draftHighlights, finish, headlineOf } from './highlights.ts';
import { type InningsSummary, saveSummary } from './store.ts';

interface Parts {
  sql: Sql;
  bus: Bus;
  log: FastifyBaseLogger;
  ai: Ai;
}

/**
 * Called by the leader after every ball. When an innings ends, publishes a summary of it.
 *
 * Fans get the version written by code straight away. If the model can word it better, that version
 * replaces it a moment later. The figures are the same in both.
 */
export async function summariseInnings(
  { sql, bus, log, ai }: Parts,
  { match, ball, state, inningsEnded }: PlayedBall,
): Promise<void> {
  if (!inningsEnded) return;
  const innings = state.innings[ball.innings - 1];
  if (!innings) return;
  try {
    const all = await ballsAfter(sql, match.id, match.runFirstSeq - 1, ball.seq);
    const drafts = draftHighlights(
      innings,
      all.filter((one) => one.innings === ball.innings),
    );
    const publish = async (summary: InningsSummary) => {
      await saveSummary(sql, summary);
      bus.publish(JSON.stringify({ type: 'summary', ...summary }));
    };
    const summary: InningsSummary = {
      matchId: match.id,
      run: match.runNo,
      innings: ball.innings,
      headline: headlineOf(state, innings),
      highlights: drafts.map(finish),
      writtenBy: 'code',
    };
    await publish(summary);

    const lines = await reword(sql, ai, log, drafts);
    if (!lines) return;
    const highlights = summary.highlights.map((one, i) => ({ ...one, text: lines[i] ?? one.text }));
    await publish({ ...summary, highlights, writtenBy: 'ai' });
  } catch (err) {
    log.error({ err, matchId: match.id, seq: ball.seq }, 'Could not summarise the innings');
  }
}

const INSTRUCTIONS = `You write the highlights of a cricket innings for fans on their phones.

You get three sentences with gaps in curly brackets, such as {batter} and {runs}. Rewrite each as one lively sentence of at most 25 words, in the same order.

- Keep every gap of a sentence, exactly once each, and use no others. Each gap already includes its unit: {runs} becomes "64 runs".
- Gaps for people become full names, so never put "the" before them.
- Keep the meaning. Never swap what the gaps refer to.
- Write no names, no digits and no numbers in words. Add no facts: you know nothing else about the match.
- Use only letters and simple punctuation.`;

/** The model's wording for all three highlights, or null if any of them fails the check. */
async function reword(
  sql: Sql,
  ai: Ai,
  log: FastifyBaseLogger,
  drafts: Draft[],
): Promise<string[] | null> {
  const written = await ai.run({
    feature: 'summary',
    instructions: INSTRUCTIONS,
    input: JSON.stringify(drafts.map(({ label, line }) => ({ label, line }))),
    schema: z.object({ lines: z.array(z.string().max(300)).length(drafts.length) }),
    maxTokens: 400,
    timeoutMs: 15_000,
  });
  if (!written) return null;

  const lines: string[] = [];
  for (const [i, draft] of drafts.entries()) {
    const line = written.lines[i] ?? '';
    const problem = keepsEveryGap(line, draft) ? problemWithProse(line, draft.gaps, 240) : 'gaps';
    const text = fill(line, draft.gaps);
    if (problem || !text) {
      noteRefusal(sql, log, {
        feature: 'summary',
        line,
        problem: problem === 'gaps' ? 'leaves out a fact, or adds one' : (problem ?? 'is empty'),
        instead: finish(draft).text,
      });
      return null;
    }
    lines.push(text);
  }
  return lines;
}

function keepsEveryGap(line: string, { gaps }: Draft): boolean {
  const used = [...line.matchAll(/\{(\w+)\}/g)].map(([, gap]) => gap).sort();
  return used.join() === Object.keys(gaps).sort().join();
}
