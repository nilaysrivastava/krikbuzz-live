import { setTimeout as wait } from 'node:timers/promises';
import { type Model, ModelError, type ModelReply } from './model.ts';

/**
 * How long the first model has to itself when a fan is waiting. It usually needs less, but now and
 * then it takes several seconds.
 */
const HEAD_START_MS = 900;

/**
 * Two models as one. The second is asked when the first one fails, or when a fan is waiting and the
 * first is slow. The first good reply wins and the other request is stopped.
 *
 * Google counts its limits for each model apart, so this also helps when the first has none left.
 *
 * One refusal settles it. If either model will not touch a text, we do not shop around for a yes.
 */
export function withBackup(first: Model, second: Model): Model {
  return {
    name: `${first.name}, then ${second.name}`,
    // Close enough for our budget: the second is asked for a small share of the calls.
    price: first.price,

    async generate(request) {
      const decided = new AbortController();
      const signal = AbortSignal.any([request.signal, decided.signal]);
      const main = first.generate({ ...request, signal });
      try {
        const early = await Promise.race([
          main.catch(nullUnlessRefused),
          ...(request.urgent ? [wait(HEAD_START_MS, null, { ref: false })] : []),
        ]);
        if (early) return early;
        request.signal.throwIfAborted();
        const other = second.generate({ ...request, signal });
        return await Promise.race([Promise.any([main, other]), refusal(main), refusal(other)]);
      } catch (err) {
        // Both failed. The first one's reason says most about how long to leave them alone.
        throw err instanceof AggregateError ? err.errors[0] : err;
      } finally {
        decided.abort();
      }
    },
  };
}

const isRefusal = (err: unknown) => err instanceof ModelError && err.reason === 'refused';

function nullUnlessRefused(err: unknown): null {
  if (isRefusal(err)) throw err;
  return null;
}

/** Fails if the model refuses. Whatever else happens, it stays silent. */
const refusal = (reply: Promise<ModelReply>) =>
  new Promise<never>((_, reject) => {
    reply.catch((err) => isRefusal(err) && reject(err));
  });
