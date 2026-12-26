import { setTimeout as wait } from 'node:timers/promises';
import { type Model, ModelError, type ModelReply } from './model.ts';

/**
 * How long the first model has to itself. It usually needs less than a second, but now and then it
 * takes ten. When no fan is waiting, there is time to see whether it was only a little slow.
 */
const HEAD_START_MS = { urgent: 900, calm: 3_000 };

/**
 * Two models as one. The second is asked when the first one fails or is slow. The first good reply
 * wins and the other request is stopped.
 *
 * Google counts its limits for each model apart. So when the first has no calls left, the second does
 * the work alone until the first said to come back.
 *
 * One refusal settles it. If either model will not touch a text, we do not shop around for a yes.
 */
export function withBackup(first: Model, second: Model): Model {
  let firstIsBackAt = 0;
  return {
    name: `${first.name}, then ${second.name}`,
    // Close enough for our budget: the second costs a little less.
    price: first.price,

    async generate(request) {
      if (Date.now() < firstIsBackAt) return second.generate(request);
      const decided = new AbortController();
      const signal = AbortSignal.any([request.signal, decided.signal]);
      const main = first.generate({ ...request, signal });
      main.catch((err) => {
        firstIsBackAt = Date.now() + waitFor(err);
      });
      try {
        const early = await Promise.race([
          main.catch(nullUnlessRefused),
          wait(HEAD_START_MS[request.urgent ? 'urgent' : 'calm'], null, { ref: false }),
        ]);
        if (early) return early;
        request.signal.throwIfAborted();
        const other = second.generate({ ...request, signal });
        return await Promise.race([Promise.any([main, other]), refusal(main), refusal(other)]);
      } catch (err) {
        if (!(err instanceof AggregateError)) throw err;
        // Both failed. Tell the caller about the one that can be asked again soonest, or one model
        // without calls for the rest of the day would keep the other from being tried.
        const [one, other] = err.errors;
        throw waitFor(other) < waitFor(one) ? other : one;
      } finally {
        decided.abort();
      }
    },
  };
}

/** How long a model that was asked too often wants to be left alone, in milliseconds. */
const waitFor = (err: unknown): number =>
  err instanceof ModelError && err.reason === 'busy' ? err.retryAfterMs : 0;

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
