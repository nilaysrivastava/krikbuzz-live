import { motion } from 'motion/react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { useLive } from '@/lib/live';
import type { MatchView } from '@/lib/match';
import { type InningsSummary, useSummary } from '@/lib/summary';

/** The three highlights of the last innings to finish. Shows nothing until there is one. */
export function Summary() {
  const { latest, isNews, load } = useSummary();
  const view = useLive((live) => live.view);
  const shown = latest && view && hasSeenEnd(latest, view) ? latest : null;
  const key = shown && `${shown.run}-${shown.innings}`;
  useEffect(() => {
    void load();
  }, [load]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per innings, not per rewording
  useEffect(() => {
    if (shown && isNews) toast(shown.headline, { description: shown.highlights[0]?.text });
  }, [key]);
  if (!shown || !view) return null;

  return (
    <motion.div
      key={key}
      initial="hidden"
      animate="shown"
      variants={{ shown: { transition: { staggerChildren: 0.12 } } }}
      className="rounded-2xl bg-panel p-4"
    >
      <h2 className="text-lg font-extrabold">{titleOf(shown, view)}</h2>
      <p className="text-mute">{shown.headline}</p>
      <ol className="mt-1">
        {shown.highlights.map(({ label, figure, text }) => (
          <motion.li
            key={label}
            variants={{ hidden: { opacity: 0, x: -16 }, shown: { opacity: 1, x: 0 } }}
            className="grid grid-cols-[84px_1fr] items-center gap-3 border-b border-line py-3 last:border-0 last:pb-0"
          >
            <b
              aria-hidden="true"
              className="numerals text-[clamp(30px,9vw,40px)] font-extrabold whitespace-nowrap text-team lg:text-[38px]"
            >
              {figure}
            </b>
            <span>
              <span className="block text-sm text-mute">{label}</span>
              <span className="block leading-snug">{text}</span>
            </span>
          </motion.li>
        ))}
      </ol>
    </motion.div>
  );
}

/** The summary can arrive while the last ball is still in the air. Do not give the result away. */
function hasSeenEnd({ run, innings }: InningsSummary, view: MatchView): boolean {
  if (run !== view.run) return run < view.run;
  return Boolean(view.state.innings[innings - 1]?.ended);
}

function titleOf({ run, innings }: InningsSummary, view: MatchView): string {
  if (run !== view.run) return 'Last match';
  return innings === 1 ? 'First innings highlights' : 'Match highlights';
}
