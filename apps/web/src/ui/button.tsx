import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const LOOKS = {
  solid: 'bg-lamp text-on-light hover:bg-white',
  team: 'bg-team text-on-light hover:brightness-110',
  outline: 'border-2 border-line text-ink hover:border-mute',
  quiet: 'text-mute hover:text-ink',
};

/** Based on shadcn/ui's button, with our own looks. Always at least 44 px tall, for thumbs. */
export function Button({
  look = 'solid',
  className,
  ...props
}: ComponentProps<'button'> & { look?: keyof typeof LOOKS }) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-bold whitespace-nowrap transition active:scale-[.97] disabled:opacity-50 disabled:active:scale-100',
        LOOKS[look],
        className,
      )}
      {...props}
    />
  );
}
