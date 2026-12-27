import { setTimeout as wait } from 'node:timers/promises';
import { playerById } from '@krikbuzz/engine';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Ai } from '../ai/ai.ts';
import { noteRefusal } from '../ai/refusals.ts';
import type { Sql } from '../db/client.ts';
import type { Bus } from '../live/bus.ts';
import type { Crowd } from '../live/crowd.ts';
import type { BallRow } from '../matches/store.ts';
import { problemWith } from './check.ts';
import { fill, gapsFor, kindOf } from './lines.ts';
import { lineFor, openLineFor } from './pick.ts';

/** If the model takes longer than a ball, the balls that pile up are written together. */
const AT_ONCE = 4;
/** Older balls than this have scrolled away. They keep the line from the bank. */
const MAX_WAITING = 8;

/** The balls fans talk about. These get a live line even when there are few left to give. */
export const isBigMoment = (ball: BallRow): boolean =>
  ball.wicketKind !== null || ball.runsBat === 6;

/** One call for the balls that matter, with the newest of the others in the room that is left. */
export function bigMomentsFirst(balls: BallRow[]): BallRow[] {
  const big = balls.filter(isBigMoment);
  const others = balls.filter((ball) => !isBigMoment(ball)).reverse();
  return [...big, ...others].slice(0, AT_ONCE).sort((a, b) => a.seq - b.seq);
}

const INSTRUCTIONS = `You are a cricket commentator writing for fans who follow a match on their phones.

You get a list of balls. Write one lively, natural sentence for each, or two very short ones, of at most 20 words.

Facts come only from the ball:
- Never write a name, a number or a field position yourself. Leave a gap in curly brackets instead, using only the gaps listed for that ball. Do not write "leg side" or "off side" either.
- The gaps are for our code, which puts the names and figures in after you. You do not know them, so never fill a gap yourself. Copy it letter by letter, curly brackets included.
- A gap for a figure already has its unit, so never write "runs", "km/h" or "metres" after it. A gap for a person becomes a full name, so never write "the {batter}".
- Say what happened, using the words in "event". Do not call it a wicket, a four or a six if it was not one.
- For a wicket, say who is out with {out}.
- You are not told which shot was played or what kind of delivery it was. So no sweep, pull, hook, cut, drive, flick or edge, and no yorker, bouncer or swing. Nobody dances down the track, and nothing finds the edge. Say plays, works, pushes, sends, hits, finds or times it.
- Only a "spin" bowler spins or flights the ball. Only a "fast" bowler has pace.
- Do not mention earlier balls, the score, records, the crowd, umpires or the weather. You do not know them.

Style: vary how you start, and do not start with {speed} or with a word such as "charging" or "looking". "example" shows a plain way to say it. Do better than that, and do not copy it. Use only letters and simple punctuation.

Good lines:
- four: "{batter} leans into it and threads the gap at {zone} for four!"
- six: "Oh, that is enormous! {batter} sends it {distance} over {zone} for six."
- caught: "{batter} goes for glory, but {fielder} is waiting at {zone}. {out} is caught!"
- lbw: "Big shout from {bowler}, and it is given! {out} is lbw."
- leg bye: "Off the pads of {batter}, and they sneak a leg bye."
- no run: "Nothing doing. {bowler} keeps {batter} quiet, and there is no run."`;

const reply = z.object({
  lines: z.array(z.object({ id: z.number().int(), line: z.string().max(300) })).max(AT_ONCE),
});

const OFF_THE_BAT = ['no run', 'single', 'two runs', 'three runs', 'four', 'five', 'six'] as const;

/** What happened, in the words a commentator would use. */
function eventOf(ball: BallRow): string {
  const kind = kindOf(ball);
  if (kind === 'caughtAndBowled') return 'caught and bowled';
  if (ball.wicketKind) return ball.wicketKind === 'runout' ? 'run out' : ball.wicketKind;
  if (kind === 'noballRuns') return `no-ball, and ${OFF_THE_BAT[ball.runsBat]} off the bat`;
  if (ball.extraType === 'noball') return 'no-ball';
  if (ball.extraType === 'legbye') return 'leg bye';
  if (ball.extraType) return ball.extraType;
  return OFF_THE_BAT[ball.runsBat] ?? '';
}

/** Offered the speed of every ball, the model reads out every one. */
const worthTiming = ({ speedKph, seq }: BallRow) => speedKph >= 145 || seq % 5 === 0;

/** What the model is told about a ball: its own data and nothing else. */
function describe(ball: BallRow, index: number) {
  const noball = ball.extraType === 'noball';
  return {
    id: index + 1,
    event: eventOf(ball),
    batHand: playerById(ball.strikerId).batHand,
    bowling: playerById(ball.bowlerId).bowlingStyle,
    gaps: Object.keys(gapsFor(ball))
      .filter((gap) => gap !== 'speed' || worthTiming(ball))
      .filter((gap) => gap !== 'runs' || !noball)
      .map((gap) => `{${gap}}`),
    // With its gaps open, so that it shows how to leave them.
    example: openLineFor(noball ? { ...ball, runsBat: 0, extraRuns: 1 } : ball),
  };
}

/**
 * Replaces the line from the bank with one the model writes for this very ball, a moment later.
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
  private readonly triedAgain = new WeakSet<BallRow>();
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
    if (!this.ai.ready('calm') || !this.crowd.isHere(ball.matchId)) return;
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
      const balls = await this.choose();
      if (balls.length === 0) return;
      this.lastCall = Date.now();
      await this.write(balls).catch((err) => this.log.error({ err }, 'Commentary failed'));
    }
  }

  /** Takes the balls for the next call, or none if this is not worth one of the calls we have left. */
  private async choose(): Promise<BallRow[]> {
    const pace = await this.ai.pace().catch((err) => {
      this.log.error({ err }, 'Could not see how many calls are left');
      return 'none' as const;
    });
    if (pace === 'every ball') return this.waiting.splice(0, AT_ONCE);
    // The others stay, in case a big moment comes along soon and has room for them.
    if (pace === 'none' || !this.waiting.some(isBigMoment)) return [];
    return bigMomentsFirst(this.waiting.splice(0));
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
    if (!written) {
      // Perhaps questions and chat took this minute's calls. A big moment gets one more chance.
      const missed = balls.filter((ball) => isBigMoment(ball) && !this.triedAgain.has(ball));
      for (const ball of missed) this.triedAgain.add(ball);
      this.waiting.unshift(...missed);
      return;
    }

    const rows: { matchId: string; seq: number; text: string }[] = [];
    for (const { id, line } of written.lines) {
      const ball = balls[id - 1];
      if (!ball || rows.some(({ seq }) => seq === ball.seq)) continue;
      const problem = problemWith(line, ball);
      const text = problem ? null : fill(line, gapsFor(ball));
      if (text) rows.push({ matchId: ball.matchId, seq: ball.seq, text });
      else {
        noteRefusal(this.sql, this.log, {
          feature: 'commentary',
          line,
          problem: problem ?? 'has a gap we cannot fill',
          instead: lineFor(ball),
        });
      }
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
