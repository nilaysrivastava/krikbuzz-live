import { setTimeout as wait } from 'node:timers/promises';
import { playerById } from '@krikbuzz/engine';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Ai } from '../ai/ai.ts';
import type { Sql } from '../db/client.ts';
import type { Bus } from '../live/bus.ts';
import type { Crowd } from '../live/crowd.ts';
import type { BallRow } from '../matches/store.ts';
import { problemWith } from './check.ts';
import { fill, gapsFor, openLineFor } from './lines.ts';

/** If the model takes longer than a ball, the balls that pile up are written together. */
const AT_ONCE = 4;
/** Older balls than this have scrolled away. They keep the line written by code. */
const MAX_WAITING = 8;

const INSTRUCTIONS = `You are a cricket commentator writing for fans who follow a match on their phones.

You get a list of balls. Write one lively sentence for each, or two very short ones, of at most 20 words.

Facts come only from the ball:
- Never write a name, a number or a field position yourself. Leave a gap in curly brackets instead, using only the gaps listed for that ball. For example: "{batter} leans into it and threads the gap at {zone} for four!"
- Say plainly what happened: use the word in "event" for a wicket, a four, a six, a wide, a no-ball or a bye.
- Do not mention earlier balls, the score, records, the crowd, umpires or the weather. You do not know them.
- Do not call something a wicket, a four or a six if it was not one.
- "example" shows a plain way to say it. Do better than that, and do not copy it.
- Use only letters and simple punctuation.`;

const reply = z.object({
  lines: z.array(z.object({ id: z.number().int(), line: z.string().max(300) })).max(AT_ONCE),
});

/** What the model is told about a ball: its own data and nothing else. */
function describe(ball: BallRow, index: number) {
  return {
    id: index + 1,
    event: ball.wicketKind ?? ball.extraType ?? `${ball.runsBat} off the bat`,
    batHand: playerById(ball.strikerId).batHand,
    bowling: playerById(ball.bowlerId).bowlingStyle,
    gaps: Object.keys(gapsFor(ball)).map((gap) => `{${gap}}`),
    // With its gaps open, so that it shows how to leave them.
    example: openLineFor(ball),
  };
}

/**
 * Replaces the line written by code with a livelier one from the model, a moment later.
 *
 * It works beside the match and never in its way: the ball has already gone out to fans. Only the
 * server that bowls does this, so each ball is written once.
 */
export class CommentaryWriter {
  private readonly ai: Ai;
  private readonly sql: Sql;
  private readonly bus: Bus;
  private readonly crowd: Crowd;
  private readonly log: FastifyBaseLogger;
  private readonly gapMs: number;
  private lastCall = 0;
  private waiting: BallRow[] = [];
  private working: Promise<void> | null = null;

  constructor(options: {
    ai: Ai;
    sql: Sql;
    bus: Bus;
    crowd: Crowd;
    log: FastifyBaseLogger;
    /** Time between calls. The balls bowled meanwhile are written together, in fewer calls. */
    gapMs: number;
  }) {
    this.ai = options.ai;
    this.sql = options.sql;
    this.bus = options.bus;
    this.crowd = options.crowd;
    this.log = options.log;
    this.gapMs = options.gapMs;
  }

  add(ball: BallRow): void {
    if (!this.ai.ready || !this.crowd.isHere(ball.matchId)) return;
    this.waiting.push(ball);
    this.waiting = this.waiting.slice(-MAX_WAITING);
    this.working ??= this.work().finally(() => {
      this.working = null;
    });
  }

  /** Resolves when nothing is waiting. For tests. */
  async idle(): Promise<void> {
    while (this.working) await this.working;
  }

  private async work(): Promise<void> {
    while (this.waiting.length > 0) {
      const tooSoon = this.lastCall + this.gapMs - Date.now();
      if (tooSoon > 0) await wait(tooSoon, null, { ref: false });
      this.lastCall = Date.now();
      const balls = this.waiting.splice(0, AT_ONCE);
      await this.write(balls).catch((err) => this.log.error({ err }, 'Commentary failed'));
    }
  }

  private async write(balls: BallRow[]): Promise<void> {
    const written = await this.ai.run({
      feature: 'commentary',
      instructions: INSTRUCTIONS,
      input: JSON.stringify(balls.map(describe)),
      schema: reply,
      maxTokens: 100 * balls.length,
      timeoutMs: 8_000,
    });
    if (!written) return;

    const rows: { matchId: string; seq: number; text: string }[] = [];
    for (const { id, line } of written.lines) {
      const ball = balls[id - 1];
      if (!ball || rows.some(({ seq }) => seq === ball.seq)) continue;
      const problem = problemWith(line, ball);
      const text = problem ? null : fill(line, gapsFor(ball));
      if (text) rows.push({ matchId: ball.matchId, seq: ball.seq, text });
      else this.log.warn({ seq: ball.seq, problem, line }, 'Commentary line refused');
    }
    if (rows.length === 0) return;
    await this.sql`insert into commentary ${this.sql(rows)} on conflict do nothing`;
    for (const { matchId, seq, text } of rows) {
      // Not called `seq`, because only balls carry that.
      const message = { type: 'commentary', matchId, ballSeq: seq, text, by: 'ai' };
      this.bus.publish(JSON.stringify(message));
    }
  }
}
