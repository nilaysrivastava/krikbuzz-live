import { setTimeout as wait } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import { type Model, ModelError, type ModelReply, type ModelRequest } from './model.ts';

/**
 * How long a model has to itself before the next one is asked too. It usually needs less than a
 * second, but now and then it takes ten. When no fan is waiting, there is time to see whether it was
 * only a little slow.
 */
const HEAD_START_MS = { urgent: 900, calm: 3_000 };

/** A model that let us down this often in a row is probably out of order. Asking it costs time. */
const TOO_MANY_MISSES = 3;
const REST_MS = 60_000;
/** Whatever a provider says, look again after this. */
const LONGEST_REST_MS = 60 * 60_000;

interface Member {
  model: Model;
  /** Not asked before this time. */
  backAt: number;
  /** How often in a row it failed or was late. */
  misses: number;
  answered: number;
}

/** How one of the models is doing, as this copy of the app sees it. */
export interface Standing {
  name: string;
  /** Kept for fans who are waiting for a reply. */
  onlyIfUrgent: boolean;
  resting: boolean;
  /** Replies we used since this copy started. */
  answered: number;
}

/**
 * Several models as one. They are asked in order: the next one when the one before fails or is slow.
 * The first good reply wins and the other requests are stopped.
 *
 * A model that says it has no calls left is skipped until the time it gave. One that keeps failing
 * or being late is skipped for a minute. So when a provider is down, only the first few calls notice.
 *
 * A spare with few calls is kept for fans who are waiting, and leaves background work to the others.
 *
 * One refusal settles it. If any model will not touch a text, we do not shop around for a yes.
 */
export class Backups implements Model {
  readonly name: string;
  readonly price: Model['price'];
  private readonly members: Member[];
  private readonly log: FastifyBaseLogger;

  constructor(models: [Model, ...Model[]], log: FastifyBaseLogger) {
    this.name = models.map(({ name }) => name).join(', then ');
    this.price = models[0].price;
    this.members = models.map((model) => ({ model, backAt: 0, misses: 0, answered: 0 }));
    this.log = log;
  }

  standings(): Standing[] {
    const now = Date.now();
    return this.members.map(({ model: { name, onlyIfUrgent = false }, backAt, answered }) => ({
      name,
      onlyIfUrgent,
      resting: backAt > now,
      answered,
    }));
  }

  async generate(request: ModelRequest): Promise<ModelReply> {
    const team = this.teamFor(request);
    const able = team.filter(isBack);
    if (able.length === 0) throw nobodyLeft(team);
    const headStartMs = HEAD_START_MS[request.urgent ? 'urgent' : 'calm'];
    const decided = new AbortController();
    const signal = AbortSignal.any([request.signal, decided.signal]);
    const asked: Promise<ModelReply>[] = [];
    try {
      for (const member of able) {
        const turn = { over: false };
        const latest = this.ask(member, { ...request, signal }, turn);
        asked.push(latest);
        const early = await Promise.race([
          firstGood(asked),
          latest.catch(nullUnlessRefused),
          wait(headStartMs, null, { ref: false }),
        ]);
        if (early) return early;
        // It may still answer, which clears this again.
        if (!turn.over) this.missed(member, new Error(`No reply in ${headStartMs} ms`));
        request.signal.throwIfAborted();
      }
      const late = await firstGood(asked);
      if (late) return late;
    } finally {
      decided.abort();
    }
    if (!team.some(isBack)) throw nobodyLeft(team);
    // At least one of them can be asked again now, so tell the caller about that failure. Otherwise
    // one model without calls for the rest of the day would keep the others from being tried.
    const errors = await Promise.all(asked.map((reply) => reply.catch((err: unknown) => err)));
    throw errors.find((err) => waitFor(err) === 0) ?? errors[0];
  }

  /** Everyone who may be asked, resting or not. */
  private teamFor({ urgent }: ModelRequest): Member[] {
    const team = this.members.filter(({ model }) => urgent || !model.onlyIfUrgent);
    return team.length > 0 ? team : this.members;
  }

  /** Sets `turn.over` once the model has answered or failed. */
  private async ask(
    member: Member,
    request: ModelRequest,
    turn: { over: boolean },
  ): Promise<ModelReply> {
    try {
      const reply = await member.model.generate(request);
      member.misses = 0;
      member.backAt = 0;
      member.answered += 1;
      return { ...reply, by: member.model };
    } catch (err) {
      // Being stopped, because another model was quicker, says nothing about this one.
      if (!isRefusal(err) && !request.signal.aborted) this.missed(member, err);
      throw err;
    } finally {
      turn.over = true;
    }
  }

  private missed(member: Member, err: unknown): void {
    member.misses += 1;
    const askedToWait = Math.min(waitFor(err), LONGEST_REST_MS);
    const restMs = askedToWait || (member.misses >= TOO_MANY_MISSES ? REST_MS : 0);
    member.backAt = Date.now() + restMs;
    this.log.warn({ err, model: member.model.name, restMs }, 'A model was no help');
  }
}

const isBack = ({ backAt }: Member) => backAt <= Date.now();

function nobodyLeft(team: Member[]): ModelError {
  const soonest = Math.min(...team.map(({ backAt }) => backAt));
  const retryAfterMs = Math.max(0, soonest - Date.now());
  return new ModelError('busy', 'Every model is resting', { retryAfterMs });
}

/** The first good reply, or null once all of them have failed. Throws if one refuses. */
function firstGood(asked: Promise<ModelReply>[]): Promise<ModelReply | null> {
  const refusals = asked.map(
    (reply) =>
      new Promise<never>((_, reject) => {
        reply.catch((err) => isRefusal(err) && reject(err));
      }),
  );
  const good = Promise.any(asked).catch(({ errors }: AggregateError) => {
    const refused = errors.find(isRefusal);
    if (refused) throw refused;
    return null;
  });
  return Promise.race([good, ...refusals]);
}

/** How long a model that was asked too often wants to be left alone, in milliseconds. */
const waitFor = (err: unknown): number =>
  err instanceof ModelError && err.reason === 'busy' ? err.retryAfterMs : 0;

const isRefusal = (err: unknown) => err instanceof ModelError && err.reason === 'refused';

function nullUnlessRefused(err: unknown): null {
  if (isRefusal(err)) throw err;
  return null;
}
