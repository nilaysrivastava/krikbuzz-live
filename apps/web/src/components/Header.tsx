import type { Outcome } from '@krikbuzz/engine';
import { Eye, LogOut, UserRound } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api';
import { useLive } from '@/lib/live';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { MATCH_PATH } from '@/lib/which';
import { Button } from '@/ui/button';
import { AccountSheet } from './AccountSheet';
import { MatchMenu } from './MatchMenu';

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
      <MatchMenu />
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
  const [managing, setManaging] = useState(false);
  async function nudge(next: Outcome): Promise<void> {
    try {
      await api('POST', `${MATCH_PATH}/simulate`, { next });
      toast.success(`Next ball: ${next}`);
    } catch (error) {
      toast.error(messageOf(error));
    }
  }
  const item =
    'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-3 outline-none data-highlighted:bg-line';
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            look="outline"
            // Holds what is on show, so that saying "click MA" works too.
            aria-label={`${name} (${initialsOf(name)}), your menu`}
            className="max-w-40 bg-deep/80 max-sm:size-11 max-sm:rounded-full max-sm:px-0"
          >
            {/* A phone has room for the initials only. */}
            <span aria-hidden="true" className="sm:hidden">
              {initialsOf(name)}
            </span>
            <span aria-hidden="true" className="truncate max-sm:hidden">
              {name}
            </span>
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
            <DropdownMenu.Item className={item} onSelect={() => setManaging(true)}>
              <UserRound aria-hidden="true" className="size-4" /> Your account
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={leave}>
              <LogOut aria-hidden="true" className="size-4" /> Sign out
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <AccountSheet open={managing} onClose={() => setManaging(false)} />
    </>
  );
}

const initialsOf = (name: string) =>
  name
    .split(' ')
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? '')
    .join('');
