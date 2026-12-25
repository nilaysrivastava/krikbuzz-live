import { X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button.tsx';

/** A sheet from the bottom on a phone, a box in the middle on a larger screen. */
export function Sheet({
  open,
  onClose,
  title,
  description,
  wide = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(now) => !now && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-deep/80" />
        <Dialog.Content
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 max-h-[92svh] overflow-y-auto rounded-t-3xl bg-night p-5 pb-[max(20px,env(safe-area-inset-bottom))] shadow-2xl sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:p-7',
            wide ? 'sm:w-[640px]' : 'sm:w-[420px]',
          )}
        >
          <Dialog.Title className="pr-12 text-2xl font-extrabold">{title}</Dialog.Title>
          <Dialog.Description className="mt-1 mb-5 text-mute">{description}</Dialog.Description>
          {children}
          {/* Last in the page order, so that focus starts in the first field. */}
          <Dialog.Close asChild>
            <Button look="quiet" aria-label="Close" className="absolute top-3.5 right-3 px-3">
              <X aria-hidden="true" className="size-5" />
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
