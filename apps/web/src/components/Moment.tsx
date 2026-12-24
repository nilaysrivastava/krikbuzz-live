import { useEffect, useState } from 'react';
import { useLive } from '@/lib/live';
import type { Ball } from '@/lib/match';
import { cn } from '@/lib/utils';

const SHOW_MS = 1_700;

/** The word that fills the ground for a four, a six or a wicket. */
export function Moment() {
  const [ball, setBall] = useState<Ball | null>(null);

  useEffect(
    () =>
      useLive.subscribe((now, before) => {
        // Only for a ball just seen live, never for one that was replayed.
        if (now.view === before.view || !now.inPlay) return;
        const latest = now.view?.balls.at(-1);
        if (latest?.seq === now.inPlay.seq && (latest.wicket || latest.runsBat >= 4))
          setBall(latest);
      }),
    [],
  );
  useEffect(() => {
    if (!ball) return;
    const timer = setTimeout(() => setBall(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [ball]);

  if (!ball) return null;
  const word = ball.wicket ? 'Out' : ball.runsBat === 6 ? 'Six' : 'Four';
  return (
    <div
      key={ball.seq}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 bottom-[34%] z-10 grid animate-[moment_1.7s_both] place-content-center text-center"
    >
      <b
        className={cn(
          'numerals text-[clamp(130px,42vw,300px)] leading-[.8]! font-extrabold tracking-tight uppercase',
          ball.wicket
            ? 'text-out [text-shadow:0_0_50px_#ff2c3a99]'
            : 'text-lamp [text-shadow:0_0_40px_var(--team)]',
        )}
      >
        {word}
      </b>
      <span className="mt-2 text-xl font-bold">
        {ball.wicket ? ball.wicket.batter.name : ball.batter.name}
      </span>
    </div>
  );
}
