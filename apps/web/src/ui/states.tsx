import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button.tsx';

/** What to show when there is nothing yet, or something went wrong. Always says what to do next. */
export function Notice({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div
      className="grid justify-items-start gap-3 rounded-2xl bg-panel p-4 text-mute"
      role={onRetry ? 'alert' : undefined}
    >
      <p>{children}</p>
      {onRetry && (
        <Button look="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-lg bg-panel', className)} />;
}
