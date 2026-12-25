import { ChevronDown } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { linkTo, MATCH_ID } from '@/lib/which';

interface Listed {
  id: string;
  title: string;
  status: 'scheduled' | 'live' | 'completed';
  innings: { teamId: string; runs: number; wickets: number; overs: string }[];
  teams: { id: string; shortName: string }[];
  result: string | null;
}

/** The name at the top. Opens a list of every match, with its score. */
export function MatchMenu() {
  const [matches, setMatches] = useState<Listed[] | null>(null);
  const load = () =>
    api<{ matches: Listed[] }>('GET', '/matches').then(
      (found) => setMatches(found.matches),
      () => setMatches([]),
    );
  return (
    <DropdownMenu.Root onOpenChange={(open) => open && void load()}>
      <h1 className="numerals text-[25px] font-extrabold whitespace-nowrap lg:text-3xl">
        <DropdownMenu.Trigger
          className="flex min-h-11 items-center gap-1"
          aria-label="Krikbuzz Live, all matches"
        >
          Krikbuzz Live
          <ChevronDown aria-hidden="true" className="size-4 text-mute" />
        </DropdownMenu.Trigger>
      </h1>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          className="z-50 w-72 rounded-2xl bg-panel p-1.5 shadow-2xl"
        >
          {matches === null && <p className="p-3 text-mute">Looking for matches…</p>}
          {matches?.length === 0 && <p className="p-3 text-mute">Could not load the matches.</p>}
          {matches?.map((match) => (
            <DropdownMenu.Item key={match.id} asChild>
              <a
                href={linkTo(match.id)}
                aria-current={match.id === MATCH_ID ? 'page' : undefined}
                className={cn(
                  'block rounded-xl px-3 py-2.5 leading-snug outline-none data-highlighted:bg-line',
                  match.id === MATCH_ID && 'bg-deep',
                )}
              >
                <span className="flex items-center justify-between gap-3">
                  <b>{match.title}</b>
                  {match.status === 'live' && (
                    <span className="flex items-center gap-1.5 text-sm">
                      <span aria-hidden="true" className="size-2 rounded-full bg-out" />
                      Live
                    </span>
                  )}
                </span>
                <span className="block text-sm text-mute">{scoreOf(match)}</span>
              </a>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function scoreOf({ status, innings, teams, result }: Listed): string {
  if (status === 'scheduled') return 'Not started';
  if (result) return result;
  return innings
    .map(({ teamId, runs, wickets, overs }) => {
      const name = teams.find(({ id }) => id === teamId)?.shortName ?? '';
      return `${name} ${runs}/${wickets} (${overs})`;
    })
    .join(', ');
}
