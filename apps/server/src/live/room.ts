import type { FastifyBaseLogger } from 'fastify';
import type { Queryable } from '../db/client.ts';
import { ballsAfter, findMatch } from '../matches/store.ts';
import { ballView } from '../matches/views.ts';
import type { Client } from './client.ts';

interface RecentBall {
  seq: number;
  run: number;
  /** The exact text sent to fans. Built once per ball, not once per fan. */
  text: string;
}

/** All the balls we keep anywhere, about an hour, so reconnects are answered from memory. */
const KEEP_IN_MEMORY = 1_500;
/** How long after a ball an empty frame follows it. Long enough not to be lost together with it. */
const NUDGE_AFTER_MS = 100;
/** Balls handed to a fan's connection at once. After that, wait until they have left. */
const BURST = 50;

/**
 * Everyone on this server watching one match.
 *
 * The rule that makes the feed reliable: balls enter `recent` strictly in order with no gaps, and
 * only from there do they go out to fans.
 */
export class Room {
  readonly clients = new Set<Client>();
  readonly matchId: string;
  private readonly sql: Queryable;
  private readonly log: FastifyBaseLogger;
  private readonly keep: number;
  private recent: RecentBall[] = [];
  private lastSeq = 0;
  private runFirstSeq = 1;
  private lastBallAt = Date.now();
  private nudge: NodeJS.Timeout | undefined;
  /** Work on the ball sequence runs one step at a time, in the order it arrived. */
  private queue: Promise<unknown>;
  /** Resolves to false if there is no such match. */
  readonly opened: Promise<boolean>;

  constructor(matchId: string, sql: Queryable, log: FastifyBaseLogger, keep = KEEP_IN_MEMORY) {
    this.matchId = matchId;
    this.sql = sql;
    this.log = log;
    this.keep = keep;
    this.opened = this.load();
    // Balls that arrive while loading wait in this queue, so none slip past.
    this.queue = this.opened.catch(() => {});
  }

  private async load(): Promise<boolean> {
    const match = await findMatch(this.sql, this.matchId);
    if (!match) return false;
    this.runFirstSeq = match.runFirstSeq;
    this.lastSeq = Math.max(0, match.lastSeq - this.keep);
    await this.catchUp();
    // The oldest balls may have been cleared, or there may be none yet.
    this.lastSeq = Math.max(this.lastSeq, match.lastSeq);
    return true;
  }

  /** Takes a ball from the bus. */
  offer(seq: number, run: number, text: string): Promise<void> {
    return this.inOrder(async () => {
      if (seq <= this.lastSeq) return; // Already have it.
      // A jump means an earlier message was lost. Fetch what is missing before going on.
      if (seq > this.lastSeq + 1) await this.catchUp();
      if (seq === this.lastSeq + 1) this.append({ seq, run, text });
    });
  }

  /** Looks for balls the bus never delivered. Called often if the bus is down, rarely if not. */
  checkForMissed(quietForMs: number): void {
    if (Date.now() - this.lastBallAt < quietForMs) return;
    void this.inOrder(() => this.catchUp());
  }

  /**
   * Passes on a line of commentary, and puts it on the ball in memory too, so that fans who arrive
   * later get the ball with its final line. It waits its turn behind any balls still being added.
   */
  addCommentary(ballSeq: number, text: string, message: string): Promise<void> {
    return this.inOrder(async () => {
      const ball = this.recent.find(({ seq }) => seq === ballSeq);
      if (ball) {
        const withLine = { ...JSON.parse(ball.text), commentary: text, commentaryBy: 'ai' };
        ball.text = JSON.stringify(withLine);
      }
      this.broadcast(message);
    });
  }

  /** Sends something that is not a ball, such as a chat message. */
  broadcast(text: string): void {
    for (const client of this.clients) if (client.live) client.send(text);
  }

  /**
   * Brings a fan up to date, then switches them to live.
   *
   * `since` is the last seq they have. 0 means from the start of the current match, and null means
   * only new balls.
   */
  async admit(client: Client, since: number | null, watching = 0): Promise<void> {
    await this.queue;
    // A fan arriving from another server can be a moment ahead of this one. Catch up first, or they
    // would be sent the same ball twice.
    if (since !== null && since > this.lastSeq) await this.inOrder(() => this.catchUp());
    if (!client.open) return; // Left while we were getting ready.
    this.clients.add(client);

    let cursor = this.startingPoint(since);
    const { matchId, lastSeq } = this;
    client.send(JSON.stringify({ type: 'hello', matchId, lastSeq, from: cursor, watching }));

    // Balls are sent a few at a time, each group only when the one before has left. Someone who never
    // reads would otherwise make us hold a whole replay in memory for every connection they open.
    for (;;) {
      if (!client.open) return;
      const inMemory = cursor + 1 >= this.oldestInMemory();
      const balls = inMemory
        ? this.recent.filter((ball) => ball.seq > cursor)
        : await this.fromDatabase(cursor);
      // What is left is small, or the balls asked for were cleared. The last step handles both.
      if (balls.length === 0 || (inMemory && balls.length <= BURST)) break;
      const group = balls.slice(0, BURST);
      for (const ball of group) {
        this.tellIfGap(client, cursor, ball.seq);
        cursor = ball.seq;
        if (ball === group.at(-1)) await client.sendAndWait(ball.text);
        else client.send(ball.text);
      }
    }

    // There is no await from here to the end, so no ball can arrive in between and be missed.
    for (const ball of this.recent) {
      if (ball.seq <= cursor) continue;
      this.tellIfGap(client, cursor, ball.seq);
      client.send(ball.text);
      cursor = ball.seq;
    }
    client.live = true;
  }

  /** Balls too old to be in memory. */
  private async fromDatabase(cursor: number): Promise<{ seq: number; text: string }[]> {
    const page = await ballsAfter(this.sql, this.matchId, cursor, this.lastSeq, BURST);
    return page.map((ball) => ({ seq: ball.seq, text: JSON.stringify(ballView(ball)) }));
  }

  /** Old balls are eventually cleared. A fan who asks for them is told, never quietly skipped. */
  private tellIfGap(client: Client, cursor: number, nextSeq: number): void {
    if (nextSeq === cursor + 1) return;
    client.send(JSON.stringify({ type: 'gap', from: cursor + 1, to: nextSeq - 1 }));
  }

  private startingPoint(since: number | null): number {
    if (since === null) return this.lastSeq;
    if (since === 0) return this.runFirstSeq - 1;
    // A seq we never reached means the fan's copy is wrong. `hello.from` tells them where they are.
    return Math.min(since, this.lastSeq);
  }

  private oldestInMemory(): number {
    return this.recent[0]?.seq ?? this.lastSeq + 1;
  }

  private async catchUp(): Promise<void> {
    const balls = await ballsAfter(this.sql, this.matchId, this.lastSeq);
    const [first] = balls;
    // Only after hours offline. `recent` must never contain a hole, so start it again.
    if (first && first.seq > this.lastSeq + 1) this.recent = [];
    for (const ball of balls) {
      this.append({ seq: ball.seq, run: ball.runNo, text: JSON.stringify(ballView(ball)) });
    }
  }

  private append(ball: RecentBall): void {
    const newest = this.recent.at(-1);
    if (newest && newest.run !== ball.run) this.runFirstSeq = ball.seq;
    this.recent.push(ball);
    if (this.recent.length > this.keep) this.recent.shift();
    this.lastSeq = ball.seq;
    this.lastBallAt = Date.now();
    this.broadcast(ball.text);
    clearTimeout(this.nudge);
    this.nudge = setTimeout(() => {
      for (const client of this.clients) client.nudge();
    }, NUDGE_AFTER_MS);
  }

  private inOrder(step: () => Promise<void>): Promise<void> {
    const result = this.queue.then(step).catch((err) => {
      // The next ball, or the next check, sees the gap and tries again.
      this.log.error({ err, matchId: this.matchId }, 'Live feed step failed');
    });
    this.queue = result;
    return result;
  }
}
