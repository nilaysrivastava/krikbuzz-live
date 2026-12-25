import type { Outcome } from '@krikbuzz/engine';
import { Eye, LogOut } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api';
import { useLive } from '@/lib/live';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';

const STATUS = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

export function Header() {
  const status = useLive((live) => live.status);
  const watching = useLive((live) => live.watching);
  const { user, open } = useSession();
  return (
    <header className="absolute inset-x-0 top-0 z-20 flex items-center gap-3 bg-linear-to-b from-deep/90 to-transparent px-4 pt-[max(12px,env(safe-area-inset-top))] pb-2 lg:from-transparent lg:px-8 lg:pt-4">
      <h1 className="numerals text-[25px] font-extrabold whitespace-nowrap lg:text-3xl">
        Krikbuzz Live
      </h1>
      <p
        role="status"
        className="flex items-center gap-2 rounded-full bg-deep/80 px-3 py-0.5 text-sm whitespace-nowrap"
      >
        <span
          aria-hidden="true"
          className={cn(
            'size-2 rounded-full',
            status === 'live' ? 'bg-out' : 'bg-mute',
            status !== 'live' && status !== 'offline' && 'animate-pulse',
          )}
        />
        {STATUS[status]}
        {status === 'live' && watching !== null && (
          <span className="flex items-center gap-1 text-mute tabular-nums max-[359px]:hidden">
            <Eye aria-hidden="true" className="size-3.5" />
            {watching.toLocaleString()}
            <span className="sr-only">watching</span>
          </span>
        )}
      </p>
      <div className="ml-auto min-w-0">
        {user ? (
          <Account name={user.name} admin={user.role === 'admin'} />
        ) : (
          <Button onClick={open}>Sign in</Button>
        )}
      </div>
    </header>
  );
}

const NUDGES: [Outcome, string][] = [
  ['six', 'Make the next ball a six'],
  ['four', 'Make the next ball a four'],
  ['wicket', 'Make the next ball a wicket'],
];

function Account({ name, admin }: { name: string; admin: boolean }) {
  const leave = useSession((session) => session.leave);
  async function nudge(next: Outcome): Promise<void> {
    try {
      await api('POST', '/matches/demo/simulate', { next });
      toast.success(`Next ball: ${next}`);
    } catch (error) {
      toast.error(messageOf(error));
    }
  }
  const item =
    'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-3 outline-none data-highlighted:bg-line';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          look="outline"
          className="max-w-40 bg-deep/80 max-[359px]:max-w-25 max-[359px]:px-2.5"
        >
          <span className="truncate">{name}</span>
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 min-w-56 rounded-2xl bg-panel p-1.5 shadow-2xl"
        >
          {admin &&
            NUDGES.map(([outcome, label]) => (
              <DropdownMenu.Item
                key={outcome}
                className={item}
                onSelect={() => void nudge(outcome)}
              >
                {label}
              </DropdownMenu.Item>
            ))}
          <DropdownMenu.Item className={item} onSelect={leave}>
            <LogOut aria-hidden="true" className="size-4" /> Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
