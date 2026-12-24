import { useEffect, useState } from 'react';
import { useLive } from '@/lib/live';
import { describe } from './symbols';

/**
 * Speaks to screen readers. A ball every 2.5 seconds would never stop talking, so it announces only
 * wickets and the score at the end of each over.
 */
export function Announcer() {
  const [text, setText] = useState('');
  useEffect(
    () =>
      useLive.subscribe((now, before) => {
        // One new ball. A bigger jump is a replay after reconnecting, which is old news.
        if (!now.view || now.view.lastSeq !== (before.view?.lastSeq ?? 0) + 1) return;
        const ball = now.view.balls.at(-1);
        if (!ball) return;
        const { runs, wickets } = ball.score;
        if (ball.wicket) setText(`Wicket. ${describe(ball)} ${runs} for ${wickets}.`);
        else if (ball.isLegal && ball.ball === 6) {
          setText(`End of over ${ball.over + 1}. ${runs} for ${wickets}.`);
        }
      }),
    [],
  );
  return (
    <p aria-live="polite" className="sr-only">
      {text}
    </p>
  );
}
