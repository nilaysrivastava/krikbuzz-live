import { formatOvers, type MatchState, playerById, teamById } from '@krikbuzz/engine';
import { Award, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { Tabs } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { messageOf } from '@/lib/api';
import {
  type FinishedMatch,
  finishedCard,
  type Season as SeasonData,
  useResults,
} from '@/lib/results';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';
import { Sheet } from '@/ui/sheet';
import { Notice, Skeleton } from '@/ui/states';
import { InningsTabs } from './Scorecard';

const colourOf = (playerId: string) => teamById(playerId.replace(/-\d+$/, '')).color;

/** Every finished match, and the records they add up to. */
export function Season() {
  const { season, results, error, load } = useResults();
  const box = useRef<HTMLDivElement>(null);
  // On a phone this sits in a tab nobody may open, so it asks for its data only when it is seen.
  useEffect(() => {
    if (!box.current) return;
    const watcher = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      watcher.disconnect();
      void load();
    });
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, [load]);

  return (
    <div ref={box}>
      <h2 className="mb-3 text-lg font-extrabold">Season so far</h2>
      {error ? (
        <Notice onRetry={() => void load()}>{error}</Notice>
      ) : !season || !results ? (
        <Skeleton className="h-72" />
      ) : season.played === 0 ? (
        <Notice>
          No match has finished yet. The first result will be here when this one ends.
        </Notice>
      ) : (
        <>
          <HeadToHead season={season} />
          <Tabs.Root defaultValue="results" className="mt-5">
            <Tabs.List
              aria-label="Season"
              className="mb-2 flex gap-1 overflow-x-auto rounded-xl bg-deep p-1"
            >
              <Tab value="results">Results</Tab>
              {season.tables.map(({ id, label }) => (
                <Tab key={id} value={id}>
                  {label}
                </Tab>
              ))}
            </Tabs.List>
            <Tabs.Content value="results">
              <Results />
            </Tabs.Content>
            {season.tables.map((table) => (
              <Tabs.Content key={table.id} value={table.id}>
                <Table lines={table.lines} />
              </Tabs.Content>
            ))}
          </Tabs.Root>
        </>
      )}
    </div>
  );
}

const Tab = ({ value, children }: { value: string; children: string }) => (
  <Tabs.Trigger
    value={value}
    className="min-h-9 shrink-0 rounded-lg px-3 text-sm font-semibold whitespace-nowrap text-mute data-[state=active]:bg-lamp data-[state=active]:text-on-light"
  >
    {children}
  </Tabs.Trigger>
);

/** Who leads the series, as one bar in the two sides' colours. */
function HeadToHead({ season: { wins, played, tied } }: { season: SeasonData }) {
  const sides = ['comets', 'tuskers'].map((id) => ({ ...teamById(id), won: wins[id] ?? 0 }));
  return (
    <div className="rounded-2xl bg-panel p-4">
      <div className="flex justify-between gap-3">
        {sides.map(({ id, name, won }, index) => (
          <p key={id} className={cn('leading-tight', index === 1 && 'text-right')}>
            <b className="numerals block text-[44px] font-extrabold">{won}</b>
            <span className="text-mute">{name}</span>
          </p>
        ))}
      </div>
      <div aria-hidden="true" className="mt-3 flex h-2.5 gap-1 overflow-hidden rounded-full">
        {sides.map(({ id, won, color }) => (
          <motion.span
            key={id}
            className="rounded-full"
            style={{ background: color }}
            initial={{ flexGrow: 1 }}
            animate={{ flexGrow: Math.max(won, 0.02) }}
            transition={{ type: 'spring', stiffness: 90, damping: 20 }}
          />
        ))}
      </div>
      <p className="mt-2 text-sm text-mute">
        {`${played} ${played === 1 ? 'match' : 'matches'} played${tied ? `, ${tied} tied` : ''}`}
      </p>
    </div>
  );
}

function Table({ lines }: { lines: SeasonData['tables'][number]['lines'] }) {
  if (lines.length === 0) return <Notice>Nothing to show yet.</Notice>;
  return (
    <ol>
      {lines.map(({ playerId, value, detail, share }, index) => (
        <li
          key={`${playerId}-${detail}`}
          className="grid grid-cols-[24px_1fr_auto] items-center gap-3 border-b border-line py-2.5 last:border-0"
        >
          <span className="text-mute tabular-nums">{index + 1}</span>
          <span className="min-w-0">
            <span className="block truncate font-semibold">{playerById(playerId).name}</span>
            <span className="block text-sm text-mute">{detail}</span>
            <motion.span
              aria-hidden="true"
              className="mt-1.5 block h-1.5 origin-left rounded-full"
              style={{ background: colourOf(playerId), width: `${share * 100}%` }}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.5, delay: index * 0.05, ease: 'easeOut' }}
            />
          </span>
          <b className="numerals text-[30px]">{value}</b>
        </li>
      ))}
    </ol>
  );
}

function Results() {
  const { results, more, loadOlder } = useResults();
  const [open, setOpen] = useState<FinishedMatch | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function older(): Promise<void> {
    setProblem(null);
    await loadOlder().catch((error) => setProblem(messageOf(error)));
  }
  return (
    <>
      <ol>
        {results?.map((match) => (
          <li key={match.run} className="border-b border-line last:border-0">
            <button
              type="button"
              onClick={() => setOpen(match)}
              className="group grid w-full grid-cols-[1fr_auto] items-center gap-3 py-3 text-left"
            >
              <span className="min-w-0">
                <span className="block text-sm text-mute">
                  {`Match ${match.run}, ${ago(match.finishedAt)}`}
                </span>
                {match.innings.map(({ teamId, runs, wickets, legalBalls }) => (
                  <span
                    key={teamId}
                    className={cn(
                      'flex justify-between gap-3',
                      match.winnerId === teamId ? 'font-bold' : 'text-mute',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 rounded-full"
                        style={{ background: teamById(teamId).color }}
                      />
                      {teamById(teamId).name}
                    </span>
                    <span className="tabular-nums">
                      {`${runs}/${wickets}`}
                      <span className="font-normal text-mute">{` (${formatOvers(legalBalls)})`}</span>
                    </span>
                  </span>
                ))}
                <span className="mt-1 flex items-center gap-1.5 text-sm text-mute">
                  <Award aria-hidden="true" className="size-4 text-lamp" />
                  <span className="sr-only">Player of the match: </span>
                  {playerById(match.playerOfMatchId).name}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-5 text-mute transition-transform group-hover:translate-x-0.5"
              />
            </button>
          </li>
        ))}
      </ol>
      {problem && <Notice>{problem}</Notice>}
      {more && (
        <Button look="outline" className="mt-3 w-full" onClick={() => void older()}>
          Show older matches
        </Button>
      )}
      <Sheet
        wide
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open ? `Match ${open.run}` : ''}
        description={
          open
            ? `${open.result}. Player of the match: ${playerById(open.playerOfMatchId).name}.`
            : ''
        }
      >
        {open && <OldCard key={open.run} run={open.run} />}
      </Sheet>
    </>
  );
}

function OldCard({ run }: { run: number }) {
  const [state, setState] = useState<MatchState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` asks again after a failure
  useEffect(() => {
    let wanted = true;
    setProblem(null);
    finishedCard(run).then(
      (card) => wanted && setState(card),
      (error) => wanted && setProblem(messageOf(error)),
    );
    return () => {
      wanted = false;
    };
  }, [run, tries]);
  if (problem) return <Notice onRetry={() => setTries(tries + 1)}>{problem}</Notice>;
  if (!state) return <Skeleton className="h-96" />;
  return <InningsTabs state={state} />;
}

function ago(at: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
