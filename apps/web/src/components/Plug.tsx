import { Check, Unplug, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useBehind } from '@/lib/behind';
import { CUT_MS, usePlug } from '@/lib/plug';
import { verdictOf } from '@/lib/recovery';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';
import { KIND_COLOURS, kindOf, symbolOf } from './symbols';

/** Lets anyone cut their own live connection and watch the missed balls come back. */
export function Plug() {
  const { stage, pull } = usePlug();
  const busy = stage === 'cut' || stage === 'returning';
  return (
    <section
      id="plug"
      aria-label="Pull the plug"
      className="grid grid-cols-1 gap-3 rounded-2xl border-2 border-line p-4"
    >
      <div>
        <h3 className="text-lg font-extrabold">Pull the plug</h3>
        <p className="text-mute">
          Fans lose their signal all the time. Cut your own live connection for ten seconds while
          the match goes on, and see whether you miss a ball.
        </p>
      </div>
      <div role="status" className="grid grid-cols-1 gap-3 empty:hidden">
        {busy && <Away />}
        {stage === 'done' && <Result />}
        {stage === 'failed' && (
          <p className="font-semibold text-out">
            Your own network has not come back yet. The missed balls arrive as soon as it does.
          </p>
        )}
      </div>
      {!busy && (
        <Button look={stage === 'done' ? 'outline' : 'team'} onClick={pull}>
          <Unplug aria-hidden="true" className="size-5" />
          {stage === 'ready' ? 'Cut my connection' : 'Cut it again'}
        </Button>
      )}
    </section>
  );
}

/** While we are cut off: the match runs away from us. */
function Away() {
  const { stage, had, until } = usePlug();
  const match = useBehind((behind) => behind.status?.feed.lastSeq ?? 0);
  const load = useBehind((behind) => behind.load);
  const [left, setLeft] = useState(CUT_MS);
  useEffect(() => {
    const clock = setInterval(() => setLeft(Math.max(0, until - Date.now())), 200);
    // Ordinary requests still work, so we can ask how far the match has got.
    const ask = setInterval(() => void load(), 1_000);
    return () => {
      clearInterval(clock);
      clearInterval(ask);
    };
  }, [until, load]);
  const behind = Math.max(0, match - had);
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <Counter label="The match is at ball" value={Math.max(match, had)} />
        <Counter label="You stopped at ball" value={had} cut />
      </div>
      <p className="font-semibold">
        {stage === 'returning' || left === 0
          ? 'Signal is back. Asking for everything after your last ball…'
          : `${behind === 0 ? 'Cut off.' : `${behind} ${behind === 1 ? 'ball' : 'balls'} behind.`} Back in ${Math.ceil(left / 1000)} s`}
      </p>
      <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-panel">
        <span
          className="block h-full rounded-full bg-out transition-[width] duration-200 ease-linear"
          style={{ width: `${(left / CUT_MS) * 100}%` }}
        />
      </span>
    </>
  );
}

const Counter = ({ label, value, cut }: { label: string; value: number; cut?: boolean }) => (
  <p className={cn('rounded-xl bg-panel p-3', cut && 'text-out')}>
    <span className="block text-sm leading-tight text-mute">{label}</span>
    <b className="numerals text-[28px] font-extrabold">{value.toLocaleString('en-IN')}</b>
  </p>
);

function Result() {
  const { had, upTo, arrived, tookMs, agrees } = usePlug();
  const seqs = arrived.map(({ seq }) => seq);
  const { missed, recovered, repeated, inOrder } = verdictOf(had, upTo, seqs);
  if (missed === 0) return <p>No ball was bowled while you were away. Try it again.</p>;
  const lost = missed - recovered;
  return (
    <>
      <ol aria-label="The balls you missed" className="flex flex-wrap gap-2">
        {arrived.map((ball) => (
          <li
            key={ball.seq}
            className={cn('grid rounded-lg px-2.5 py-1 text-center', KIND_COLOURS[kindOf(ball)])}
          >
            <b className="numerals text-[21px]">{symbolOf(ball)}</b>
            <span className="text-sm tabular-nums">{ball.seq}</span>
          </li>
        ))}
      </ol>
      <ul className="grid gap-1.5">
        <Point ok={lost === 0}>
          {`${missed} ${missed === 1 ? 'ball' : 'balls'} missed, ${recovered} came back ${tookMs} ms after the signal did`}
        </Point>
        <Point ok={repeated === 0 && inOrder}>
          {repeated === 0 && inOrder ? 'None came twice, and all in order' : 'Some came twice'}
        </Point>
        {agrees !== null && (
          <Point ok={agrees}>
            {agrees
              ? 'The API, asked separately, lists the same balls'
              : 'The API lists other balls'}
          </Point>
        )}
      </ul>
      <p className="text-sm text-mute">
        {`This page said "I have everything up to ${had}", and the server sent what came after.`}
      </p>
    </>
  );
}

const Point = ({ ok, children }: { ok: boolean; children: ReactNode }) => (
  <li className="flex items-start gap-2 font-semibold">
    {ok ? (
      <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-team" />
    ) : (
      <X aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-out" />
    )}
    <span>{children}</span>
  </li>
);
