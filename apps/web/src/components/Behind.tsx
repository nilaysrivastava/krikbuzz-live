import { Crown, Database, Radio, Server, ShieldX, Smartphone } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { type Status, useBehind } from '@/lib/behind';
import { cn } from '@/lib/utils';
import { Sheet } from '@/ui/sheet';
import { Notice, Skeleton } from '@/ui/states';

const REFRESH_MS = 3_000;
const SOURCE = 'https://github.com/nilaysrivastava/krikbuzz-live';

/** How the app works, shown with what it is doing right now. */
export function Behind({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet
      wide
      open={open}
      onClose={onClose}
      title="Behind the scenes"
      description="What happens between a ball being bowled and you seeing it. Everything here is live."
    >
      <Inside />
    </Sheet>
  );
}

function Inside() {
  const { status, error, load, setClock } = useBehind();
  useEffect(() => {
    void load();
    void setClock().catch(() => {});
    const timer = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, setClock]);
  if (!status) {
    return error ? (
      <Notice onRetry={() => void load()}>{error}</Notice>
    ) : (
      <Skeleton className="h-96" />
    );
  }
  return (
    <div className="grid gap-7">
      <Journey status={status} />
      <Servers status={status} />
      <Models status={status} />
      <Refused status={status} />
      <p className="text-sm text-mute">
        Every line of code is public.{' '}
        <a
          href={SOURCE}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-ink underline underline-offset-4"
        >
          Read it on GitHub
        </a>
      </p>
    </div>
  );
}

/** The five stops of a ball. They light up one after another each time one arrives. */
function Journey({ status: { servers, feed } }: { status: Status }) {
  const delays = useBehind((behind) => behind.delays);
  const latest = delays.at(-1);
  const leader = servers.find((server) => server.leader)?.name ?? 'One server';
  const typical = [...delays].sort((a, b) => a.ms - b.ms)[Math.floor(delays.length / 2)]?.ms;
  // Numbers rise by one, so a jump is a ball that never came.
  const missed = delays.reduce(
    (sum, { seq }, index) => sum + (index === 0 ? 0 : seq - (delays[index - 1]?.seq ?? seq) - 1),
    0,
  );
  const stops: [typeof Server, string, string][] = [
    [Server, `${leader} bowls`, 'Only one server bowls. If it stops, the other takes over.'],
    [Database, 'Postgres saves it', 'With the next number in line. Nothing is sent before this.'],
    [Radio, 'Redis passes it on', 'To every server at once. If it fails, they look in Postgres.'],
    [
      Server,
      'Each server checks the number',
      'A missing ball is fetched before the next one goes out.',
    ],
    [
      Smartphone,
      latest ? `You have it after ${latest.ms} ms` : 'You have it',
      'Your phone adds up the score itself and compares it with ours.',
    ],
  ];
  return (
    <section aria-label="The journey of a ball">
      <ol>
        {stops.map(([Icon, title, text], index) => (
          <li key={text} className="grid grid-cols-[44px_1fr] gap-3">
            <span className="grid justify-items-center" aria-hidden="true">
              <span
                // A new key starts the glow again.
                key={latest?.seq ?? 0}
                style={{ animationDelay: `${index * 130}ms` }}
                className={cn(
                  'grid size-11 place-items-center rounded-full bg-panel',
                  latest && 'animate-[glow_1.1s_ease-out_both]',
                )}
              >
                <Icon className="size-5" />
              </span>
              {index < stops.length - 1 && <span className="min-h-5 w-0.5 flex-1 bg-line" />}
            </span>
            <span className="pb-4">
              <b className="block pt-1.5 leading-snug tabular-nums">{title}</b>
              <span className="block text-sm text-mute">{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <Delays delays={delays} />
      <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Fact label="Balls so far" value={feed.lastSeq.toLocaleString('en-IN')} />
        <Fact label="Missed while you watched" value={delays.length > 0 ? String(missed) : '…'} />
        <Fact label="Longest gap this hour" value={`${(feed.longestGapMs / 1000).toFixed(2)} s`} />
        <Fact label="Usual time to you" value={typical ? `${typical} ms` : '…'} />
      </dl>
    </section>
  );
}

/** One bar for each recent ball. The line is the one second the brief allows. */
function Delays({ delays }: { delays: { seq: number; ms: number }[] }) {
  if (delays.length === 0) {
    return <p className="text-sm text-mute">Measuring how long balls take to reach you…</p>;
  }
  return (
    <figure>
      <div className="relative flex h-20 items-end gap-1 border-b border-line">
        <span className="absolute inset-x-0 top-0 border-t-[1.5px] border-dashed border-mute" />
        <span className="absolute top-1 right-0 text-sm text-mute">Limit: 1 second</span>
        {delays.map(({ seq, ms }) => (
          <span
            key={seq}
            title={`Ball ${seq}: ${ms} ms`}
            style={{ height: `${Math.max(3, Math.min(100, ms / 10))}%` }}
            className={cn(
              'max-w-5 flex-1 rounded-t-sm transition-[height]',
              ms < 1_000 ? 'bg-team' : 'bg-out',
            )}
          />
        ))}
      </div>
      <figcaption className="mt-1.5 text-sm text-mute">
        Time from the ball being saved to reaching your screen, for the last {delays.length}.
      </figcaption>
    </figure>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex flex-col-reverse justify-end rounded-xl bg-panel p-3">
    <dt className="text-sm leading-tight text-mute">{label}</dt>
    <dd className="numerals text-[28px] font-extrabold">{value}</dd>
  </div>
);

function Servers({ status: { servers } }: { status: Status }) {
  return (
    <section aria-label="Servers">
      <h3 className="mb-2 text-lg font-extrabold">Running now</h3>
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {servers.map(({ id, name, leader, fans, startedAt, release }) => (
          <li key={id} className="rounded-2xl bg-panel p-3.5">
            <p className="flex items-center justify-between gap-2">
              <b>{name}</b>
              {leader && (
                <span className="flex items-center gap-1 rounded-full bg-lamp px-2.5 py-0.5 text-sm font-bold text-on-light">
                  <Crown aria-hidden="true" className="size-3.5" />
                  Bowling
                </span>
              )}
            </p>
            <p className="mt-1 text-sm text-mute">
              {`${fans} ${fans === 1 ? 'fan' : 'fans'} connected. Up for ${since(startedAt)}. Version ${release.slice(0, 7)}.`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Which AI answers right now, and who takes over if it cannot. */
function Models({ status: { servers } }: { status: Status }) {
  // Each server keeps its own list. The one that bowls asks the most, so its view counts.
  const models = (servers.find(({ leader }) => leader) ?? servers[0])?.models ?? [];
  if (models.length < 2) return null;
  const companies = new Set(models.map(({ name }) => name.split(' ')[0])).size;
  // Commentary is most of the work, so the first that may write it is the busy one.
  const active = models.find(({ resting, onlyIfUrgent }) => !resting && !onlyIfUrgent)?.name;
  const answeredBy = (name: string) =>
    servers
      .flatMap((server) => server.models)
      .reduce((sum, model) => sum + (model.name === name ? model.answered : 0), 0);
  return (
    <section aria-label="AI models">
      <h3 className="text-lg font-extrabold">Which AI answers</h3>
      <p className="mb-3 text-mute">
        {`${models.length} models from ${companies === 1 ? 'one company' : `${companies} companies`}, asked in this order. If one is down, slow or out of free calls, the next takes over by itself.`}
      </p>
      <ol className="grid gap-1.5">
        {models.map(({ name, resting, onlyIfUrgent }) => (
          <li
            key={name}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-panel px-3.5 py-2.5"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-2.5 shrink-0 rounded-full',
                resting ? 'bg-out' : name === active ? 'bg-team' : 'bg-mute',
              )}
            />
            <span className="min-w-0 flex-1 break-words">
              <b>{name}</b>
              {onlyIfUrgent && (
                <span className="block text-sm text-mute">Kept for questions and chat</span>
              )}
            </span>
            <span className="text-sm text-mute tabular-nums">
              {`${resting ? 'Resting' : name === active ? 'Working' : 'Standing by'}, ${replies(answeredBy(name))}`}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const replies = (count: number) => (count === 1 ? '1 reply' : `${count} replies`);

function Refused({ status: { refused, ai, feed } }: { status: Status }) {
  const used = Math.min(100, Math.round((ai.calls / ai.limit) * 100));
  return (
    <section aria-label="What we stopped the AI from saying" className="grid grid-cols-1 gap-3">
      <div>
        <h3 className="text-lg font-extrabold">What we stopped the AI from saying</h3>
        <p className="text-mute">
          The AI writes sentences with gaps, and our code fills in the facts. If it writes a name or
          a number by itself, or says something the ball does not show, nobody ever sees the line.
        </p>
      </div>
      {refused.lines.length === 0 ? (
        <Notice>Nothing refused lately. The model has been behaving.</Notice>
      ) : (
        <ul className="grid gap-2.5">
          {refused.lines.map(({ line, problem, instead, at }) => (
            <li key={at + line} className="rounded-2xl bg-panel p-3.5">
              <p className="text-mute line-through decoration-out decoration-2">{line}</p>
              <p className="mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-out">
                <ShieldX aria-hidden="true" className="mt-px size-4.5 shrink-0" />
                <Reason>{`Refused: it ${problem}`}</Reason>
              </p>
              <p className="mt-1.5">
                <span className="text-sm text-mute">Fans saw: </span>
                {instead}
              </p>
            </li>
          ))}
        </ul>
      )}
      <div>
        <div
          role="img"
          aria-label={`${ai.calls} of ${ai.limit} AI calls used today`}
          className="h-2.5 overflow-hidden rounded-full bg-panel"
        >
          <span className="block h-full rounded-full bg-team" style={{ width: `${used}%` }} />
        </div>
        <p className="mt-2">{PACE[ai.pace](ai.saved)}</p>
        <p className="mt-1.5 text-sm text-mute">
          {`${ai.calls} of ${ai.limit} AI calls used today. Without the free tier they would cost $${ai.costUsd.toFixed(2)}. In the last hour the AI wrote ${feed.writtenLive} lines live for ${feed.balls} balls. The others came from lines it wrote ahead of time. ${refused.today} refused in 24 hours.`}
        </p>
      </div>
    </section>
  );
}

/** Why some balls get a line written live and others do not. */
const PACE: Record<Status['ai']['pace'], (saved: number) => string> = {
  'every ball': (saved) =>
    `Live commentary has ${saved} calls saved up, so while you watch, every ball gets a line of its own.`,
  'big moments': (saved) =>
    `Live commentary has ${saved === 1 ? 'one call' : `${saved} calls`} saved up, so it keeps them for wickets and sixes. It earns more all day.`,
  none: () => 'Live commentary has used what it saved up. It earns more all day.',
};

const Reason = ({ children }: { children: ReactNode }) => <span>{children}.</span>;

function since(at: string): string {
  const minutes = Math.floor((Date.now() - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}
