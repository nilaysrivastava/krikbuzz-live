import { Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useListen } from '@/lib/listen';
import { useLive } from '@/lib/live';
import type { Ball } from '@/lib/match';
import { useHindi } from '@/lib/radio';
import { cn } from '@/lib/utils';
import { describe } from './symbols';

/** The text for a ball in the fan's language, and whether the model wrote it for this very ball. */
export function useLine(ball: Ball): { text: string; hindi: boolean; justWritten: boolean } {
  const later = useLive((live) => live.lines[ball.seq]);
  const language = useListen((listen) => listen.language);
  const { hindi } = useHindi();
  const inHindi = language === 'hi' ? hindi?.hindiLine(ball) : undefined;
  if (inHindi) return { text: inHindi, hindi: true, justWritten: false };
  return {
    // During a release, a page can be newer than the server and get balls with no line.
    text: later ?? ball.commentary ?? describe(ball),
    hindi: false,
    justWritten: later !== undefined || ball.commentaryBy === 'ai',
  };
}

/**
 * The line for one ball. An AI wrote all of them. It starts as one from the bank, which comes with
 * the ball, and may change once to one the model has just written for this very ball, marked with a
 * spark.
 */
export function Commentary({ ball, className }: { ball: Ball; className?: string }) {
  const { text, hindi, justWritten } = useLine(ball);
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.p
        key={text}
        lang={hindi ? 'hi' : undefined}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        className={cn('leading-snug', className)}
      >
        {text}
        {justWritten && (
          <span title="Written live by AI for this ball" className="whitespace-nowrap">
            <Sparkles aria-hidden="true" className="ml-1.5 inline size-3.5 text-team" />
            <span className="sr-only"> Written live by AI</span>
          </span>
        )}
      </motion.p>
    </AnimatePresence>
  );
}
