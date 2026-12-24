import { type MotionStyle, motion } from 'motion/react';

/** A light that runs round the edge of a card. Adapted from Magic UI (MIT licence). */
export function BorderBeam({ colour, seconds = 5 }: { colour: string; seconds?: number }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-[inherit] border-2 border-transparent mask-[linear-gradient(transparent,transparent),linear-gradient(#000,#000)] mask-intersect [mask-clip:padding-box,border-box] motion-reduce:hidden"
    >
      <motion.div
        className="absolute aspect-square bg-linear-to-l from-(--beam) to-transparent"
        style={
          {
            width: 90,
            offsetPath: 'rect(0 auto auto 0 round 90px)',
            '--beam': colour,
          } as MotionStyle
        }
        initial={{ offsetDistance: '0%' }}
        animate={{ offsetDistance: '100%' }}
        transition={{ repeat: Number.POSITIVE_INFINITY, ease: 'linear', duration: seconds }}
      />
    </div>
  );
}
