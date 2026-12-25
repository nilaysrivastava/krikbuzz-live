import { BUCKETS, type Bucket, currentInnings, nextOver } from '@krikbuzz/engine';
import confetti from 'canvas-confetti';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { messageOf } from '@/lib/api';
import { useLive } from '@/lib/live';
import { hasClosed } from '@/lib/match';
import { usePredictions } from '@/lib/predictions';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { BorderBeam } from '@/ui/border-beam';
import { Skeleton } from '@/ui/states';
import { Versus } from './Versus';

const FEEL: Record<Bucket, string> = {
  '0-5': 'Tight over',
  '6-10': 'Steady over',
  '11+': 'Big over',
};
const pretty = (bucket: string) => bucket.replace('-', '–');

export function Predict() {
  const view = useLive((live) => live.view);
  const newest = useLive((live) => live.newest);
  const offline = useLive((live) => live.status === 'offline');
  const { mine, predict, settled } = usePredictions();
  const withLogin = useSession((session) => session.withLogin);
  const [sending, setSending] = useState<Bucket | null>(null);
  useCelebration();

  if (!view) return <Skeleton className="h-48" />;
  const next = nextOver(view.state);
  const innings = currentInnings(view.state);
  const chosen = next
    ? mine.find((p) => p.run === view.run && p.innings === next.innings && p.over === next.over)
    : undefined;
  const ballsLeft = 6 - (innings.legalBalls % 6);
  const betweenOvers = innings.bowlerId === null;
  const closed = newest !== null && hasClosed(view, newest);
  const picked = chosen?.bucket ?? sending;

  function choose(bucket: Bucket): void {
    withLogin('to lock in your prediction', async () => {
      // Signing up can take longer than an over, so look up which over is next only now.
      const latest = useLive.getState().newest;
      const target = latest && nextOver(latest.state);
      if (!target) {
        toast.error('That was the last over. Predictions open again with the next match.');
        return;
      }
      setSending(bucket);
      try {
        await predict({ ...target, bucket });
        if (target.over !== next?.over || target.innings !== next.innings)
          toast.success(`Your pick is in for over ${target.over + 1}`);
      } catch (error) {
        toast.error(messageOf(error));
      } finally {
        setSending(null);
      }
    });
  }

  return (
    <div className="relative">
      <h2 className="text-lg font-extrabold">
        {next
          ? `How many runs in over ${next.over + 1}${next.innings > innings.number ? ' of the chase' : ''}?`
          : 'That is the last over'}
      </h2>
      <p className="mb-3 text-mute">
        {offline
          ? 'You can predict again once you are back online.'
          : !next
            ? 'Predictions open again when the next match starts.'
            : closed
              ? 'Closed.'
              : betweenOvers
                ? 'Closing now.'
                : `Closes in ${ballsLeft} ${ballsLeft === 1 ? 'ball' : 'balls'}. 10 points if right, 3 if one away.`}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: buttons that act at once, not a form fieldset */}
      <div role="group" aria-label="Runs in the next over" className="grid grid-cols-3 gap-2.5">
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            aria-pressed={picked === bucket}
            disabled={!next || closed || offline || (picked !== undefined && picked !== null)}
            onClick={() => choose(bucket)}
            className={cn(
              'relative rounded-2xl border-2 border-line bg-deep px-1 pt-3.5 pb-3 transition enabled:hover:border-team enabled:active:scale-95',
              picked === bucket && 'border-team bg-team text-on-light',
              ((picked && picked !== bucket) || !next || closed || offline) && 'opacity-45',
            )}
          >
            <b className="numerals block text-[clamp(34px,10vw,44px)] font-extrabold whitespace-nowrap lg:text-[38px]">
              {pretty(bucket)}
            </b>
            <span className={cn('text-sm', picked === bucket ? 'text-on-light' : 'text-mute')}>
              {FEEL[bucket]}
            </span>
            {picked === bucket && <BorderBeam colour="#fff3cf" />}
          </button>
        ))}
      </div>
      <p role="status" className="mt-3 min-h-6 font-semibold">
        {sending
          ? 'Locking in…'
          : chosen
            ? `Locked in: ${pretty(chosen.bucket)} runs. Good luck.`
            : settled
              ? resultOf(settled)
              : ''}
      </p>
      <Versus next={closed ? null : next} mine={chosen?.bucket ?? null} />
    </div>
  );
}

function resultOf({
  over,
  status,
  points,
}: {
  over: number;
  status: string;
  points: number | null;
}) {
  if (status === 'void') return `Over ${over + 1} was never bowled, so that one does not count.`;
  if (points === 10) return `Spot on. 10 points for over ${over + 1}.`;
  if (points === 3) return `Close. 3 points for over ${over + 1}.`;
  return `Not this time. No points for over ${over + 1}.`;
}

function useCelebration(): void {
  const settled = usePredictions((store) => store.settled);
  useEffect(() => {
    if (settled?.points !== 10) return;
    void confetti({
      particleCount: 90,
      spread: 75,
      origin: { y: 0.75 },
      colors: ['#fff3cf', '#ff7a1a', '#19b5a5', '#ffffff'],
      disableForReducedMotion: true,
    });
  }, [settled]);
}
