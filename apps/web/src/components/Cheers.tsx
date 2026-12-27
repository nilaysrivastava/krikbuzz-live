import { Headphones } from 'lucide-react';
import { useState } from 'react';
import { type Reaction, useCheers } from '@/lib/cheers';
import { useListen } from '@/lib/listen';
import { useLive } from '@/lib/live';
import { cn } from '@/lib/utils';
import { ListenSheet } from './ListenSheet';

const FACES: [Reaction, string, string][] = [
  ['clap', '👏', 'Clap'],
  ['fire', '🔥', 'Fire'],
  ['wow', '😱', 'Wow'],
  ['heart', '❤️', 'Love it'],
  ['sad', '😢', 'Oh no'],
];
const faceOf = Object.fromEntries(FACES.map(([kind, face]) => [kind, face]));

/** Reactions from every fan, floating up over the ground. */
export function Floating() {
  const { floating, gone } = useCheers();
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden motion-reduce:hidden"
    >
      {floating.map(({ id, kind, x, delay }) => (
        <span
          key={id}
          onAnimationEnd={() => gone(id)}
          style={{ left: `${6 + x * 86}%`, animationDelay: `${delay}s` }}
          className="absolute bottom-0 animate-[float-up_2.4s_ease-out_both] text-[30px] lg:text-[38px]"
        >
          {faceOf[kind]}
        </span>
      ))}
    </div>
  );
}

/** One tap each. Everyone watching sees them a moment later. */
export function CheerBar({ className }: { className?: string }) {
  const react = useCheers((cheers) => cheers.react);
  const offline = useLive((live) => live.status === 'offline');
  const on = useListen(({ crowd, radio }) => crowd || radio);
  const [open, setOpen] = useState(false);
  return (
    <div data-part="cheer" className={cn('flex items-center gap-1.5', className)}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'flex h-11 items-center gap-2 rounded-full px-3.5 font-bold transition active:scale-95',
          on ? 'bg-team text-on-light' : 'bg-panel hover:bg-line',
        )}
      >
        <Headphones aria-hidden="true" className="size-5" />
        <span className="max-[359px]:sr-only">Listen</span>
      </button>
      {/* biome-ignore lint/a11y/useSemanticElements: buttons that act at once, not a form fieldset */}
      <div
        role="group"
        aria-label="React"
        className="flex flex-1 justify-between gap-1 lg:flex-none lg:gap-2"
      >
        {FACES.map(([kind, face, label]) => (
          <button
            key={kind}
            type="button"
            aria-label={label}
            disabled={offline}
            onClick={() => react(kind)}
            className="grid h-11 min-w-0 max-w-14 flex-1 touch-manipulation place-items-center rounded-full bg-panel text-[22px] transition hover:bg-line active:scale-75 disabled:opacity-40 lg:w-12 lg:flex-none"
          >
            <span aria-hidden="true">{face}</span>
          </button>
        ))}
      </div>
      <ListenSheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
