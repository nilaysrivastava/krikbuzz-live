import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';
import { type Scope, usePredictions } from '@/lib/predictions';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Notice, Skeleton } from '@/ui/states';

const SCOPES: [Scope, string][] = [
  ['all', 'All time'],
  ['match', 'This match'],
];

export function Leaderboard() {
  const { board, boardError, scope, loadBoard } = usePredictions();
  const me = useSession((session) => session.user?.id);
  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold">Leaderboard</h2>
        <div className="flex rounded-xl bg-deep p-1">
          {SCOPES.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={scope === id}
              onClick={() => void loadBoard(id)}
              className={cn(
                'min-h-9 rounded-lg px-3 text-sm font-semibold transition-colors',
                scope === id ? 'bg-lamp text-on-light' : 'text-mute',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {boardError ? (
        <Notice onRetry={() => void loadBoard()}>{boardError}</Notice>
      ) : !board ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-11" />
          ))}
        </div>
      ) : board.length === 0 ? (
        <Notice>
          {scope === 'all'
            ? 'Nobody has scored yet. Predict an over and take the top spot.'
            : 'No points in this match yet. The first over to finish could be yours.'}
        </Notice>
      ) : (
        <ol>
          <AnimatePresence initial={false}>
            {board.slice(0, 20).map((row) => (
              <motion.li
                layout
                // Slide only when the order changes, not when something above changes height.
                layoutDependency={row.rank}
                key={row.userId}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ type: 'spring', stiffness: 350, damping: 34 }}
                className={cn(
                  'grid grid-cols-[32px_1fr_auto] items-center rounded-xl px-3 py-2.5',
                  row.userId === me && 'bg-team font-bold text-on-light',
                )}
              >
                <span className={cn('tabular-nums', row.userId !== me && 'text-mute')}>
                  {row.rank}
                </span>
                <span className="truncate">
                  {row.name}
                  {row.userId === me && ' (you)'}
                </span>
                <b className="numerals text-[26px]">
                  {row.points}
                  <span className="sr-only"> points</span>
                </b>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
    </>
  );
}
