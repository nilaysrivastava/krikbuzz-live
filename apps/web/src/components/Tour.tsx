import { ArrowRight, Compass, X } from 'lucide-react';
import { useEffect } from 'react';
import { useAsk } from '@/lib/ask';
import { useWhatIf } from '@/lib/ask-what-if';
import { HINDI_IDEA } from '@/lib/ideas';
import { useLive } from '@/lib/live';
import type { Ball } from '@/lib/match';
import { useReel } from '@/lib/reel';
import { keyMoments, turningPoints } from '@/lib/story';
import { useTour } from '@/lib/tour';
import { MATCH_ID } from '@/lib/which';
import { Button } from '@/ui/button';

interface Stop {
  title: string;
  text: string;
  /** The tab it is on. */
  tab: string;
  /** The part of the page to light up. */
  part: string;
  action?: { label: string; run: (balls: Ball[]) => void };
}

const STOPS: Stop[] = [
  {
    title: 'A ball every 2.5 seconds',
    text: 'Our own simulator bowls every ball, and this page works out the score by itself. Just arrived? See the key moments so far.',
    tab: 'live',
    part: '[aria-label="Score"]',
    action: {
      label: 'Catch me up',
      run: (balls) => {
        const moments = keyMoments(balls);
        useReel.getState().play(moments.length > 0 ? moments : balls.slice(-1));
      },
    },
  },
  {
    title: 'Who is going to win?',
    text: 'After every ball, we play out the rest of the match 1,000 times and count who wins.',
    tab: 'live',
    part: '[aria-label="Win chance"]',
  },
  {
    title: 'Hear it, in English or Hindi',
    text: 'Switch every line to Hindi with one tap. Listen adds crowd noise and radio commentary. Tap a face, and every fan sees it.',
    tab: 'live',
    part: '[data-part="cheer"]',
  },
  {
    title: 'Beat the Bot',
    text: 'Guess the runs in the next over before it starts. A bot guesses too, from the same balls you see. Sign in to play.',
    tab: 'predict',
    part: '[aria-label="Predict the next over"]',
  },
  {
    title: 'Ask the match',
    text: 'Type or talk, in English or Hindi. Code looks up every answer, so the AI cannot invent a number.',
    tab: 'ask',
    part: '[aria-label="Ask the match"]',
    action: {
      label: 'Ask in Hindi',
      run: () => void useAsk.getState().ask(HINDI_IDEA),
    },
  },
  {
    title: 'What if?',
    text: 'These balls turned the match. Change one, such as a catch that could have been dropped, and see who would be winning.',
    tab: 'story',
    part: '[aria-label="Match story"]',
    action: {
      label: 'Change a ball',
      run: (balls) => {
        const ball = turningPoints(balls, 1, 0)[0]?.ball ?? balls.at(-1);
        if (ball) useWhatIf.getState().ask(ball);
      },
    },
  },
  {
    title: 'Now try to break it',
    text: 'Behind the scenes, you can cut your own connection for ten seconds and see whether you miss a ball. You can also see what our checks stopped the AI from saying.',
    tab: 'live',
    part: 'a[href="#behind"]',
    action: {
      label: 'Pull the plug',
      run: () => {
        location.hash = 'behind';
        // The page opens with its own animation, so look for the button a moment later.
        setTimeout(() => document.getElementById('plug')?.scrollIntoView({ block: 'center' }), 500);
      },
    },
  },
];

/** Scripts scroll smoothly even for someone who asked for less motion, unless we look. */
const glide = (): ScrollBehavior =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

/** A short walk past the best parts. It stands beside the page, so everything stays usable. */
export function Tour() {
  const { at, go, end } = useTour();
  const ready = useLive((live) => live.view !== null);
  const stop = at === null ? undefined : STOPS[at];

  // The tour has an address of its own, so that it can be linked to.
  useEffect(() => {
    const follow = () => {
      if (location.hash !== '#tour') return;
      history.replaceState(null, '', '#live');
      go(0);
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [go]);

  useEffect(() => {
    if (!stop || !ready) return;
    location.hash = stop.tab;
    let lit: Element | null = null;
    // The tab has to open before its parts can be found.
    const timer = setTimeout(() => {
      lit = document.querySelector(stop.part);
      lit?.setAttribute('data-lit', '');
      lit?.scrollIntoView({ block: 'start', behavior: glide() });
    }, 80);
    return () => {
      clearTimeout(timer);
      lit?.removeAttribute('data-lit');
    };
  }, [stop, ready]);

  if (at === null || !stop || !ready) return null;
  const last = at === STOPS.length - 1;
  function next(): void {
    if (last) {
      end();
      window.scrollTo({ top: 0, behavior: glide() });
    } else go((at ?? 0) + 1);
  }
  return (
    <aside
      aria-label="Tour"
      className="fixed inset-x-3 bottom-[calc(78px+env(safe-area-inset-bottom))] z-30 mx-auto max-w-[440px] rounded-2xl bg-lamp p-4 text-on-light shadow-2xl lg:right-8 lg:bottom-8 lg:left-auto lg:mx-0 lg:w-[420px]"
    >
      <div aria-live="polite" className="pr-9">
        <p className="text-sm">{`${at + 1} of ${STOPS.length}`}</p>
        <h2 className="text-lg leading-tight font-extrabold">{stop.title}</h2>
        <p className="mt-1 leading-snug">{stop.text}</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {at > 0 && (
          <Button
            look="quiet"
            onClick={() => go(at - 1)}
            className="mr-auto px-2 text-on-light hover:text-on-light"
          >
            Back
          </Button>
        )}
        {stop.action && (
          <Button
            look="team"
            onClick={() => stop.action?.run(useLive.getState().view?.balls ?? [])}
            className="bg-on-light text-ink"
          >
            {stop.action.label}
          </Button>
        )}
        <Button
          look="outline"
          onClick={next}
          className="border-on-light text-on-light hover:border-on-light"
        >
          {last ? 'Done' : 'Next'}
          {!last && <ArrowRight aria-hidden="true" className="size-4.5" />}
        </Button>
      </div>
      <Button
        look="quiet"
        aria-label="End the tour"
        onClick={end}
        className="absolute top-1.5 right-1.5 px-2.5 text-on-light hover:text-on-light"
      >
        <X aria-hidden="true" className="size-5" />
      </Button>
    </aside>
  );
}

/** Shown to newcomers until they take the tour or turn it down. */
export function TourOffer({ className }: { className?: string }) {
  const { at, offered, go, end } = useTour();
  if (!offered || at !== null || MATCH_ID !== 'demo') return null;
  return (
    <div className={className}>
      <div className="flex items-center gap-2 rounded-2xl bg-panel py-1.5 pr-1.5 pl-3.5">
        <Compass aria-hidden="true" className="size-5 flex-none text-lamp" />
        <p className="min-w-0 flex-1 leading-tight">
          <b>New here?</b> <span className="text-mute">See the best parts in one minute.</span>
        </p>
        <Button onClick={() => go(0)} className="px-3.5">
          Show me
        </Button>
        <Button look="quiet" aria-label="No thanks" onClick={end} className="px-2">
          <X aria-hidden="true" className="size-5" />
        </Button>
      </div>
    </div>
  );
}
