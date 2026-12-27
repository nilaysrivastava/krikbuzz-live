import { teamById, teamOf } from '@krikbuzz/engine';
import { ChevronLeft, ChevronRight, Pause, Play, Share2, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { GroundScene } from '@/ground/scene';
import { shotTiming } from '@/ground/timing';
import { useLive } from '@/lib/live';
import { type Ball, swingOf } from '@/lib/match';
import { useReel } from '@/lib/reel';
import { cardFor, shareCard } from '@/lib/share';
import { soundOf } from '@/lib/sound';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';
import { Commentary, useLine } from './Commentary';
import { WhatIfButton } from './WhatIf';

/** Time to read the line once the ball has landed. */
const READ_MS = 2_700;
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Plays chosen balls again on the ground, one after another. */
export function Reel() {
  const { balls, close } = useReel();
  return (
    <Dialog.Root open={balls !== null} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-deep/90" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 overflow-hidden bg-deep lg:inset-auto lg:top-1/2 lg:left-1/2 lg:h-[min(760px,92svh)] lg:w-[min(1080px,94vw)] lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-3xl"
        >
          {balls && <Player balls={balls} onClose={close} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Player({ balls, onClose }: { balls: Ball[]; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [landed, setLanded] = useState(false);
  // Someone who asked for less motion turns the pages by hand.
  const [paused, setPaused] = useState(calm.matches);
  /** Counts up each time a ball is played, so that the same one can be played twice. */
  const [turn, setTurn] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<GroundScene>(null);
  const ball = balls[Math.min(at, balls.length - 1)] as Ball; // Never opened without a ball.
  const { text: line } = useLine(ball);
  const many = balls.length > 1;
  const last = at === balls.length - 1;

  useEffect(() => {
    if (!canvas.current) return;
    const ground = new GroundScene(canvas.current);
    scene.current = ground;
    ground.resize();
    const observer = new ResizeObserver(() => ground.resize());
    observer.observe(canvas.current);
    return () => {
      observer.disconnect();
      ground.destroy();
      scene.current = null;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `turn` plays the same ball again
  useEffect(() => {
    if (!scene.current) return;
    setLanded(false);
    if (calm.matches) {
      scene.current.setInnings([ball]);
      setLanded(true);
      return;
    }
    scene.current.setInnings([]);
    scene.current.play(ball);
    soundOf(ball);
    const timer = setTimeout(() => setLanded(true), shotTiming(ball).lands);
    return () => clearTimeout(timer);
  }, [ball, turn]);

  useEffect(() => {
    if (!landed || paused || !many) return;
    const timer = setTimeout(() => (last ? setPaused(true) : setAt(at + 1)), READ_MS);
    return () => clearTimeout(timer);
  }, [landed, paused, many, last, at]);

  function go(to: number): void {
    if (to < 0 || to >= balls.length) return;
    setAt(to);
    setTurn(turn + 1);
  }
  function toggle(): void {
    // At the end, the button starts again from the beginning.
    if (paused && last && landed) go(0);
    setPaused(!paused);
  }
  function press(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') go(at - 1);
    if (event.key === 'ArrowRight') go(at + 1);
  }

  const word = ball.wicket
    ? 'Out'
    : ball.runsBat === 6
      ? 'Six'
      : ball.runsBat === 4
        ? 'Four'
        : null;
  const batting = teamById(teamOf(ball.batter.id));

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys, as well as the buttons below
    <div onKeyDown={press} className="relative h-full" style={{ '--team': batting.color } as never}>
      <canvas
        ref={canvas}
        role="img"
        aria-label="The ground, showing where the ball went"
        className="block h-[62%] w-full lg:h-[70%]"
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-linear-to-b from-deep to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 top-[42%] h-[21%] bg-linear-to-b from-transparent to-deep to-95% lg:top-[50%]" />

      <div className="absolute inset-x-0 top-0 p-4 pt-[max(14px,env(safe-area-inset-top))] lg:p-6">
        {many && (
          <div aria-hidden="true" className="mb-3 flex gap-1">
            {balls.map(({ seq }, index) => (
              <span key={seq} className="h-1 flex-1 overflow-hidden rounded-full bg-ink/25">
                <span
                  key={`${seq}-${index === at ? turn : ''}`}
                  className={cn(
                    'block h-full origin-left rounded-full bg-ink',
                    index > at && 'scale-x-0',
                    index === at && !calm.matches && 'animate-[fill_linear_both]',
                  )}
                  style={
                    index === at
                      ? {
                          animationDuration: `${shotTiming(ball).lands + READ_MS}ms`,
                          animationPlayState: paused ? 'paused' : 'running',
                        }
                      : undefined
                  }
                />
              </span>
            ))}
          </div>
        )}
        <div className="flex items-start justify-between gap-3">
          <div>
            <Dialog.Title className="text-lg font-extrabold">
              {many ? 'Catch me up' : 'Replay'}
            </Dialog.Title>
            <p className="text-mute">
              {`${ball.innings === 1 ? 'First innings' : 'Chase'}, ball ${ball.label}`}
              {many && <span className="sr-only">{`. ${at + 1} of ${balls.length}`}</span>}
            </p>
          </div>
          <div className="flex gap-2">
            {/* Not while the ball is in the air, which would give it away. */}
            {landed && (
              <WhatIfButton ball={ball} before={onClose} className="bg-deep/70 text-ink" />
            )}
            <Button
              look="quiet"
              aria-label="Share this ball"
              className="bg-deep/70 px-3"
              onClick={() => {
                setPaused(true);
                void shareCard(cardFor(ball, line));
              }}
            >
              <Share2 aria-hidden="true" className="size-5" />
            </Button>
            <Dialog.Close asChild>
              <Button look="quiet" aria-label="Close" className="bg-deep/70 px-3">
                <X aria-hidden="true" className="size-5" />
              </Button>
            </Dialog.Close>
          </div>
        </div>
      </div>

      {word && landed && (
        <b
          key={`${ball.seq}-${turn}`}
          aria-hidden="true"
          className={cn(
            'numerals pointer-events-none absolute inset-x-0 top-[24%] animate-[moment_1.7s_both] text-center text-[clamp(110px,34vw,240px)] leading-[.8]! font-extrabold uppercase',
            ball.wicket
              ? 'text-out [text-shadow:0_0_50px_#ff2c3a99]'
              : 'text-lamp [text-shadow:0_0_40px_var(--team)]',
          )}
        >
          {word}
        </b>
      )}

      <div className="absolute inset-x-0 bottom-0 flex h-[42%] flex-col justify-end gap-4 bg-linear-to-t from-deep from-70% to-transparent p-4 pb-[max(18px,env(safe-area-inset-bottom))] lg:h-[36%] lg:p-6">
        <div aria-live="polite">
          {/* The score would give the ball away, so it waits for the ball to land. */}
          <div className={cn('transition-opacity duration-300', !landed && 'opacity-0')}>
            <p className="flex items-end gap-3">
              <span className="numerals text-[56px] font-extrabold">
                {ball.score.runs}
                <span className="text-(--team)">/</span>
                {ball.score.wickets}
              </span>
              <span className="pb-1.5 text-mute">{`${batting.name}, ${ball.score.overs} overs`}</span>
            </p>
            <Line ball={ball} />
          </div>
        </div>
        {many && (
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <Button look="outline" disabled={at === 0} onClick={() => go(at - 1)}>
              <ChevronLeft aria-hidden="true" className="size-5" /> Back
            </Button>
            <Button
              aria-label={paused ? 'Play' : 'Pause'}
              onClick={toggle}
              className="size-13 rounded-full px-0"
            >
              {paused ? (
                <Play aria-hidden="true" className="size-6" />
              ) : (
                <Pause aria-hidden="true" className="size-6" />
              )}
            </Button>
            {last ? (
              <Button look="team" onClick={onClose}>
                Watch live
              </Button>
            ) : (
              <Button look="outline" onClick={() => go(at + 1)}>
                Next <ChevronRight aria-hidden="true" className="size-5" />
              </Button>
            )}
          </div>
        )}
        {!many && (
          <Button look="outline" onClick={() => go(at)}>
            Play again
          </Button>
        )}
      </div>
    </div>
  );
}

/** What was said about the ball, and how much it mattered. */
function Line({ ball }: { ball: Ball }) {
  const balls = useLive((live) => live.view?.balls);
  const index = balls?.findIndex(({ seq }) => seq === ball.seq) ?? -1;
  const swing = balls && index > 0 ? swingOf(balls, index) : null;
  return (
    <>
      <Commentary ball={ball} className="mt-1.5 text-[19px]" />
      {swing && swing.by >= 4 && (
        <p className="mt-1.5 text-mute">
          {`Win chance: ${teamById(swing.to).name} up ${swing.by} points.`}
        </p>
      )}
    </>
  );
}
