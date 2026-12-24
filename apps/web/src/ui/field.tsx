import type { ComponentProps } from 'react';
import { useId } from 'react';
import { cn } from '@/lib/utils';

export function Field({
  label,
  hint,
  className,
  ...props
}: ComponentProps<'input'> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={cn(
          'h-12 w-full rounded-xl border-2 border-line bg-deep px-3.5 text-base placeholder:text-mute/70 focus:border-lamp focus:outline-none',
          className,
        )}
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-mute">
          {hint}
        </p>
      )}
    </div>
  );
}
