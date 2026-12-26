import {
  applyDelivery,
  createMatch,
  seededRandom,
  simulateDelivery,
  TEAMS,
} from '@krikbuzz/engine';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { BANK } from '../src/commentary/bank.ts';
import { problemWith } from '../src/commentary/check.ts';
import { fill, gapsFor, kindOf } from '../src/commentary/lines.ts';
import { lineFor, openLineFor } from '../src/commentary/pick.ts';
import { bigMomentsFirst, CommentaryWriter } from '../src/commentary/writer.ts';
import { Crowd } from '../src/live/crowd.ts';
import { createLogger } from '../src/log.ts';
import type { BallRow } from '../src/matches/store.ts';
import { aiWith, createHarness, type Harness, type Json } from './harness.ts';
import { bowlLive, Fan, type LiveServer, startLiveServer } from './live.harness.ts';

const ball = (over: Partial<BallRow> = {}): BallRow => ({
  matchId: 'demo',
  seq: 1,
  runNo: 1,
  innings: 1,
  overNo: 0,
  ballNo: 1,
  strikerId: 'comets-3',
  nonStrikerId: 'comets-1',
  bowlerId: 'tuskers-10',
  runsBat: 0,
  extraType: null,
  extraRuns: 0,
  isLegal: true,
  wicketKind: null,
  playerOutId: null,
  fielderId: null,
  shotAngle: 65,
  shotDistance: 30,
  speedKph: 141,
  scoreRuns: 0,
  scoreWickets: 0,
  scoreLegalBalls: 1,
  winChance: 50,
  createdAt: new Date(),
  ...over,
});
const four = ball({ runsBat: 4, shotDistance: 70 });
const noball = ball({ extraType: 'noball', extraRuns: 1, runsBat: 4, isLegal: false });
const wides = ball({ extraType: 'wide', extraRuns: 5, isLegal: false });
const caught = ball({ wicketKind: 'caught', playerOutId: 'comets-3', fielderId: 'tuskers-3' });

const bowlerOf = (style: string) =>
  TEAMS.flatMap(({ players }) => players).find((one) => one.bowlingStyle === style)?.id ?? '';
const spinner = bowlerOf('spin');
const medium = bowlerOf('medium');

describe('the bank of lines', () => {
  /** Every ball of 40 matches, so that each kind of ball comes up with each kind of bowler. */
  function manyBalls(): BallRow[] {
    const [comets, tuskers] = TEAMS;
    const side = (team = comets) => ({
      teamId: team?.id ?? '',
      playerIds: (team?.players ?? []).map(({ id }) => id),
    });
    const random = seededRandom(11);
    const rows: BallRow[] = [];
    for (let match = 0; match < 40; match++) {
      const sides = [side(comets), side(tuskers)] as const;
      let state = createMatch(match % 2 ? [sides[1], sides[0]] : [sides[0], sides[1]], 20);
      while (state.status === 'live') {
        const played = applyDelivery(state, simulateDelivery(state, random));
        state = played.state;
        const { wicket, shot, ...rest } = played.ball;
        rows.push(
          ball({
            ...rest,
            seq: rows.length + 1,
            wicketKind: wicket?.kind ?? null,
            playerOutId: wicket?.playerOutId ?? null,
            fielderId: wicket?.fielderId ?? null,
            shotAngle: shot?.angle ?? null,
            shotDistance: shot?.distance ?? null,
          }),
        );
      }
    }
    return rows;
  }
  const rows = manyBalls();

  test('gives every ball a line that passes the same check as the model', () => {
    for (const row of rows) {
      expect(problemWith(openLineFor(row), row), openLineFor(row)).toBeNull();
      expect(lineFor(row)).toMatch(/^[A-Z][^{}]{12,}[.!]$/);
      // A place such as "fine leg" cannot start a sentence, because nothing gives it a capital.
      expect(lineFor(row)).not.toMatch(/[.!?] [a-z]/);
    }
  });

  test('has no line that can never be used', () => {
    const usable = new Set<string>();
    for (const row of rows) {
      for (const line of BANK[kindOf(row)]) if (!problemWith(line, row)) usable.add(line);
    }
    const all = Object.values(BANK).flat();
    expect(all.filter((line) => !usable.has(line))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThan(300);
  });

  test('hardly ever says the same thing twice in five overs', () => {
    const said = rows.map(lineFor);
    const heardLately = said.filter((line, i) => said.slice(Math.max(0, i - 30), i).includes(line));
    expect(heardLately.length / said.length).toBeLessThan(0.01);
  });

  test('gives the same ball the same line, so every server and every replay agree', () => {
    expect(lineFor(four)).toBe(lineFor({ ...four }));
    expect(lineFor(ball({ seq: 1 }))).not.toBe(lineFor(ball({ seq: 2 })));
  });
});

test('a bowler who takes the catch is not placed out in the field', () => {
  const own = ball({ wicketKind: 'caught', playerOutId: 'comets-3', fielderId: 'tuskers-10' });
  expect(Object.keys(gapsFor(own)).sort()).toEqual(['batter', 'bowler', 'out', 'speed']);
  expect(Object.keys(gapsFor(caught))).toEqual(expect.arrayContaining(['fielder', 'zone']));
});

describe('checking what the model wrote', () => {
  const runOut = ball({ wicketKind: 'runout', playerOutId: 'comets-3', fielderId: 'tuskers-3' });
  test.each([
    ['{batter} leans into it and threads the gap at {zone} for four!', four],
    ['Too much width from {bowler}, and that races to the boundary.', four],
    ['{out} goes for glory and {fielder} takes a fine catch at {zone}.', caught],
    ['Beaten for pace. {bowler} is up at {speed}, and {batter} cannot score.', ball()],
    ['{batter} works it out to {zone} and stays put. No run.', ball()],
    ['{fielder} pulls off a fine catch at {zone}, and {out} has to go.', caught],
    ['{bowler} flights it and {batter} waits. No run.', ball({ bowlerId: spinner })],
    ['{fielder} hits the stumps from {zone}, and {out} is run out!', runOut],
  ])('lets through: %s', (line, row) => {
    expect(problemWith(line, row)).toBeNull();
  });

  test.each<[string, string, BallRow]>([
    ['a digit', '{batter} hits it for four, and moves to 54.', four],
    ['a number in words', '{batter} hits a four to bring up fifty.', four],
    ['a real player', '{batter} plays it like Kohli for four.', four],
    ['a six that was a four', '{batter} sends it over {zone} for a maximum boundary four.', four],
    ['a wicket that did not fall', '{batter} is gone, caught at {zone}.', ball()],
    ['the wrong way of being out', '{out} is bowled by {bowler}.', caught],
    ['stumps that nobody hit', 'Into the stumps! {out} is caught at {zone}.', caught],
    ['a run out told as bowled', '{out} is bowled, and run out as well!', runOut],
    ['a wicket it forgets to mention', '{batter} plays it towards {zone}.', caught],
    ['a four it forgets to mention', '{batter} plays it towards {zone}.', four],
    ['a field position of its own', '{batter} finds the gap at midwicket for four.', four],
    ['something about earlier balls', 'Another four from {batter}, through {zone}.', four],
    ['a dropped catch', '{fielder} drops it, and {batter} gets four.', four],
    ['a gap that does not exist', '{batter} hits it for four, says {umpire}.', four],
    ['a gap this ball does not have', '{batter} hits it {distance} for four.', four],
    ['markup', '{batter} hits <b>four</b> through {zone}.', four],
    ['a link', '{batter} hits four, see https://x.co', four],
    ['a shot it was not told about', '{batter} sweeps it past {zone} for four.', four],
    ['a delivery it was not told about', 'A yorker, and {batter} still finds four.', four],
    ['spin from a fast bowler', '{bowler} flights it, and {batter} hits four.', four],
    ['pace from a spinner', 'Too much heat for {batter}. No run.', ball({ bowlerId: spinner })],
    ['pace from a medium bowler', 'Real pace. No run.', ball({ bowlerId: medium })],
    ['the wrong person doing something', 'Charging in, {batter} hits four.', four],
    ['a unit said twice', 'Wide from {bowler}, and it costs {runs} runs.', wides],
    ['"the" before a name', 'The {batter} hits it through {zone} for four.', four],
    ['the extra run given to the batter', 'No-ball, and {batter} hits it for {runs}.', noball],
    ['footwork it was not told about', '{batter} skips down the track and hits four.', four],
    ['a length it was not told about', '{bowler} bangs it in, and {batter} hits four.', four],
    ['a wicket hidden in plain words', '{batter} is out to a fine ball. No run.', ball()],
    ['a total the bat did not need', '{batter} hits a four, for {runs}.', four],
    ['the speed as the first word', '{speed} from {bowler}, and it still goes for four.', four],
    ['a wicket without saying who is out', '{fielder} takes a fine catch at {zone}.', caught],
    ['nothing much', 'Four.', four],
    ['too much', `Four. ${'What a shot that was. '.repeat(12)}`, four],
  ])('refuses %s', (_, line, row) => {
    expect(problemWith(line, row)).not.toBeNull();
  });
});

describe('writing for a live match', () => {
  let h: Harness;
  let server: LiveServer;
  let crowd: Crowd;
  let writer: CommentaryWriter;
  beforeAll(async () => {
    // More than any test needs, so that the time of day does not matter.
    h = await createHarness({ AI_CALLS_PER_DAY: '100000' }, { withModel: true });
  });
  afterAll(() => h.close());
  beforeEach(async () => {
    server = await startLiveServer(h);
    crowd = new Crowd(server.bus);
    const log = createLogger(h.config);
    writer = new CommentaryWriter({
      ai: aiWith(h.model, h.sql, h.config),
      sql: h.sql,
      bus: server.bus,
      crowd,
      log,
      gapMs: 0,
    });
    h.model.requests.length = 0;
    return () => server.stop();
  });

  const LINE = 'Up steps {bowler}, and here is what {batter} makes of it.';
  const echo = (input: Json) => ({
    lines: input.map(({ id }: Json) => ({ id, line: LINE })),
  });
  /** Bowls a ball where nothing special happens, so that `LINE` is true of it. */
  async function plainBall(): Promise<BallRow> {
    await h.sql`update matches set next_outcome = 'dot' where id = 'demo'`;
    const seq = await bowlLive(h, server.bus, 1);
    const [row] = await h.sql<BallRow[]>`
      select * from balls where match_id = 'demo' and seq = ${seq}`;
    if (!row) throw new Error('No ball');
    return row;
  }
  const fetched = async (seq: number) =>
    (await h.call('GET', `/api/matches/demo/balls?since=${seq - 1}`)).body.balls[0];

  test('replaces the line for fans watching, for the API, and for fans who arrive later', async () => {
    h.model.reply = echo;
    const fan = await Fan.watch(server);
    crowd.report('demo', 1);
    const row = await plainBall();
    await fan.reaches(row.seq);
    const before = fan.messages.find((m) => m.type === 'ball' && m.seq === row.seq);
    expect(before).toMatchObject({ commentary: lineFor(row), commentaryBy: 'ai-bank' });

    writer.add(row);
    await fan.until(() => fan.messages.some(({ type }) => type === 'commentary'));
    const text = fill(LINE, gapsFor(row));
    const message = fan.messages.find(({ type }) => type === 'commentary');
    expect(message).toEqual({
      type: 'commentary',
      matchId: 'demo',
      ballSeq: row.seq,
      text,
      by: 'ai',
    });

    expect(await fetched(row.seq)).toMatchObject({ commentary: text, commentaryBy: 'ai' });
    const late = await Fan.watch(server, row.seq - 1);
    await late.reaches(row.seq);
    expect(late.messages.find(({ seq }) => seq === row.seq)).toMatchObject({
      commentary: text,
      commentaryBy: 'ai',
    });
    await Promise.all([fan.leave(), late.leave()]);
  });

  test('keeps the line from the bank when the model gets it wrong', async () => {
    h.model.reply = (input) => ({
      lines: [{ id: input[0].id, line: 'Six! {batter} has 99 now.' }],
    });
    crowd.report('demo', 1);
    const row = await plainBall();
    writer.add(row);
    await writer.idle();
    expect(h.model.requests).toHaveLength(1);
    expect(await fetched(row.seq)).toMatchObject({
      commentary: lineFor(row),
      commentaryBy: 'ai-bank',
    });
  });

  test('costs nothing when nobody is there, but a visit through the API counts as someone', async () => {
    h.model.reply = echo;
    writer.add(await plainBall());
    await writer.idle();
    expect(h.model.requests).toHaveLength(0);

    crowd.visit('demo');
    writer.add(await plainBall());
    await writer.idle();
    expect(h.model.requests).toHaveLength(1);
  });

  test('writes balls together when the model is slower than the match, and skips old ones', async () => {
    let release = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.model.reply = async (input) => {
      await slow;
      return echo(input);
    };
    crowd.report('demo', 1);
    const rows: BallRow[] = [];
    for (let i = 0; i < 12; i++) rows.push(await plainBall());
    const [first, ...others] = rows;
    if (first) writer.add(first);
    await vi.waitFor(() => expect(h.model.requests).toHaveLength(1));
    for (const row of others) writer.add(row);
    release();
    await writer.idle();
    const sizes = h.model.requests.map(({ input }) => JSON.parse(input).length);
    expect(sizes).toEqual([1, 4, 4]);
    // The first went out alone. Of the other eleven, the newest eight were still worth writing.
    const by = await Promise.all(rows.map(async ({ seq }) => (await fetched(seq)).commentaryBy));
    expect(by.map((who) => (who === 'ai' ? 1 : 0))).toEqual([1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
  });

  test('leaves a gap between calls, and writes the balls bowled meanwhile together', async () => {
    h.model.reply = echo;
    crowd.report('demo', 1);
    const paced = new CommentaryWriter({
      ai: aiWith(h.model, h.sql, h.config),
      sql: h.sql,
      bus: server.bus,
      crowd,
      log: createLogger(h.config),
      gapMs: 400,
    });
    const started = Date.now();
    paced.add(await plainBall());
    await vi.waitFor(() => expect(h.model.requests).toHaveLength(1));
    for (let i = 0; i < 3; i++) paced.add(await plainBall());
    await paced.idle();
    expect(Date.now() - started).toBeGreaterThanOrEqual(395);
    const sizes = h.model.requests.map(({ input }) => JSON.parse(input).length);
    expect(sizes).toEqual([1, 3]);
  });

  test('with few calls left, waits for a wicket or a six and takes the newest balls along', async () => {
    h.model.reply = () => ({ lines: [] });
    crowd.report('demo', 1);
    await vi.waitFor(() => expect(crowd.isHere('demo')).toBe(true));
    const ai = aiWith(h.model, h.sql, h.config);
    const pace = vi.spyOn(ai, 'pace').mockResolvedValue('big moments');
    const log = createLogger(h.config);
    const careful = new CommentaryWriter({ ai, sql: h.sql, bus: server.bus, crowd, log, gapMs: 0 });
    const events = () =>
      h.model.requests.map(({ input }) => JSON.parse(input).map(({ event }: Json) => event));

    for (const runsBat of [0, 1, 4, 2, 3]) {
      careful.add(ball({ seq: 10 + runsBat, runsBat }));
      await careful.idle();
    }
    expect(events()).toEqual([]);
    careful.add(ball({ seq: 20, runsBat: 6 }));
    await careful.idle();
    expect(events()).toEqual([['two runs', 'three runs', 'four', 'six']]);

    // Those that were passed over are not sent later.
    careful.add(ball({ seq: 21, wicketKind: 'bowled', playerOutId: 'comets-3' }));
    await careful.idle();
    expect(events().at(-1)).toEqual(['bowled']);

    pace.mockResolvedValue('none');
    careful.add(ball({ seq: 22, runsBat: 6 }));
    await careful.idle();
    pace.mockRejectedValue(new Error('The database is away'));
    careful.add(ball({ seq: 23, runsBat: 6 }));
    await careful.idle();
    expect(events()).toHaveLength(2);
  });

  test('a six that got no answer is tried once more, and an ordinary ball is not', async () => {
    h.model.reply = () => {
      throw new Error('503');
    };
    crowd.report('demo', 1);
    await vi.waitFor(() => expect(crowd.isHere('demo')).toBe(true));
    writer.add(ball({ seq: 30, runsBat: 1 }));
    writer.add(ball({ seq: 31, runsBat: 6 }));
    await writer.idle();
    const events = h.model.requests.map(({ input }) =>
      JSON.parse(input).map(({ event }: Json) => event),
    );
    expect(events).toEqual([['single', 'six'], ['six']]);
  });

  test('a wicket is never left out for an ordinary ball', () => {
    const over = [0, 1, 2, 3, 4, 5, 6, 7].map((seq) =>
      ball({ seq, ...(seq === 0 && { runsBat: 6 }), ...(seq === 2 && { wicketKind: 'lbw' }) }),
    );
    expect(bigMomentsFirst(over).map(({ seq }) => seq)).toEqual([0, 2, 6, 7]);
  });

  test('tells the model about the ball and nothing else', async () => {
    h.model.reply = echo;
    crowd.report('demo', 1);
    writer.add(await plainBall());
    await writer.idle();
    const input = JSON.parse(h.model.requests[0]?.input ?? '[]');
    // Not even the names. It works with the gaps alone.
    expect(JSON.stringify(input)).not.toMatch(
      new RegExp(TEAMS.flatMap((t) => t.players.map((p) => p.name)).join('|')),
    );
    expect(Object.keys(input[0]).sort()).toEqual([
      'batHand',
      'bowling',
      'event',
      'example',
      'gaps',
      'id',
    ]);
  });

  test('says what happened in words a commentator would use', async () => {
    h.model.reply = () => ({ lines: [] });
    crowd.report('demo', 1);
    // The report travels over the bus, so it takes a moment.
    await vi.waitFor(() => expect(crowd.isHere('demo')).toBe(true));
    const out = { playerOutId: 'comets-3' };
    const kinds: [string, Partial<BallRow>][] = [
      ['no run', {}],
      ['two runs', { runsBat: 2 }],
      ['six', { runsBat: 6 }],
      ['leg bye', { extraType: 'legbye', extraRuns: 1 }],
      ['no-ball', { extraType: 'noball', extraRuns: 1 }],
      ['no-ball, and four off the bat', { extraType: 'noball', extraRuns: 1, runsBat: 4 }],
      ['run out', { wicketKind: 'runout', fielderId: 'tuskers-3', ...out }],
      ['caught', { wicketKind: 'caught', fielderId: 'tuskers-3', ...out }],
      ['caught and bowled', { wicketKind: 'caught', fielderId: 'tuskers-10', ...out }],
    ];
    for (const [event, row] of kinds) {
      writer.add(ball(row));
      await writer.idle();
      const [told] = JSON.parse(h.model.requests.at(-1)?.input ?? '[]');
      expect(told.event).toBe(event);
      // Its total would count the extra run as the batter's.
      expect(told.gaps).not.toContain('{runs}');
    }
  });

  test('offers the speed only when it is worth hearing', async () => {
    h.model.reply = () => ({ lines: [] });
    crowd.report('demo', 1);
    await vi.waitFor(() => expect(crowd.isHere('demo')).toBe(true));
    const offered = async (row: Partial<BallRow>) => {
      writer.add(ball(row));
      await writer.idle();
      return JSON.parse(h.model.requests.at(-1)?.input ?? '[]')[0].gaps.includes('{speed}');
    };
    expect(await offered({ seq: 4, speedKph: 141 })).toBe(false);
    expect(await offered({ seq: 4, speedKph: 147 })).toBe(true);
    expect(await offered({ seq: 5, speedKph: 141 })).toBe(true);
  });

  test('ignores lines for balls it did not ask about', async () => {
    h.model.reply = () => ({
      lines: [
        { id: 7, line: LINE },
        { id: 0, line: LINE },
        { id: -1, line: LINE },
      ],
    });
    crowd.report('demo', 1);
    const row = await plainBall();
    writer.add(row);
    await writer.idle();
    expect((await fetched(row.seq)).commentaryBy).toBe('ai-bank');
  });
});
