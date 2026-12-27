import {
  Activity,
  CircleQuestionMark,
  ClipboardList,
  Compass,
  MessageCircle,
  Radio,
  Target,
} from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { AlertButton } from './components/AlertButton';
import { Announcer } from './components/Announcer';
import { Ask } from './components/Ask';
import { Behind } from './components/Behind';
import { Chat } from './components/Chat';
import { CheerBar } from './components/Cheers';
import { Crease } from './components/Crease';
import { Feed } from './components/Feed';
import { Header } from './components/Header';
import { LanguageSwitch } from './components/LanguageSwitch';
import { Leaderboard } from './components/Leaderboard';
import { LoginDialog } from './components/LoginDialog';
import { NotStarted } from './components/NotStarted';
import { OfflineNotice } from './components/OfflineNotice';
import { OverStrip } from './components/OverStrip';
import { Predict } from './components/Predict';
import { Reel } from './components/Reel';
import { Scorecard } from './components/Scorecard';
import { Season } from './components/Season';
import { Stage } from './components/Stage';
import { Story } from './components/Story';
import { Summary } from './components/Summary';
import { Tour, TourOffer } from './components/Tour';
import { WhatIf } from './components/WhatIf';
import { WinChance } from './components/WinChance';
import { useLive } from './lib/live';
import { useSession } from './lib/session';
import { cn } from './lib/utils';
import { Notice } from './ui/states';

const TABS = [
  { id: 'live', label: 'Live', Icon: Radio },
  { id: 'predict', label: 'Predict', Icon: Target },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
  { id: 'ask', label: 'Ask', Icon: CircleQuestionMark },
  { id: 'card', label: 'Match', Icon: ClipboardList },
] as const;
/** The last tab has three pages of its own. */
const MATCH_PAGES = [
  { id: 'card', label: 'Scorecard' },
  { id: 'story', label: 'Story' },
  { id: 'season', label: 'Season' },
] as const;
type Tab = (typeof TABS)[number]['id'] | (typeof MATCH_PAGES)[number]['id'];
const PAGES: readonly { id: Tab }[] = [...TABS, ...MATCH_PAGES];

/** Phones show one tab at a time. Large screens show everything at once. */
export function App() {
  const { load, error, view, info } = useLive();
  /** Nothing has been bowled in this match yet. */
  const waiting = !view && info?.run === 0;
  const restore = useSession((session) => session.restore);
  const [tab, setTab] = useTab();
  const behind = useBehindOpen();
  const onMatch = MATCH_PAGES.some(({ id }) => id === tab);
  /** Which of the five buttons at the bottom is lit. */
  const lit = onMatch ? 'card' : tab;
  useEffect(() => {
    void load();
    void restore();
  }, [load, restore]);

  return (
    // CSS animations respect a fan's "reduce motion" setting in index.css. This covers the rest.
    <MotionConfig reducedMotion="user">
      <Header />
      <main className="mx-auto lg:grid lg:grid-cols-[330px_minmax(0,1fr)_360px] lg:items-start lg:pb-10">
        <Stage compact={tab !== 'live'} />
        {error && (
          <div className="p-4 lg:col-span-3 lg:px-8">
            <Notice onRetry={() => void load()}>{error}</Notice>
          </div>
        )}
        <OfflineNotice />
        {view && (
          <TourOffer
            className={cn(
              'px-4 pt-3 lg:col-span-3 lg:mx-auto lg:w-[560px]',
              tab !== 'live' && 'max-lg:hidden',
            )}
          />
        )}
        {view && (
          <div
            data-part="cheer"
            className={cn(
              'grid gap-3 px-4 py-3 lg:col-span-3 lg:flex lg:items-center lg:justify-center lg:gap-6 lg:px-8 lg:pb-0',
              tab !== 'live' && 'max-lg:hidden',
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="font-semibold">Commentary in</p>
              <LanguageSwitch />
            </div>
            <CheerBar className="lg:gap-4" />
          </div>
        )}
        {/* With nothing to show, the message above stands alone. */}
        {waiting && <NotStarted title={info.title} overs={info.oversPerInnings} />}
        {(view || !error) && !waiting && (
          <>
            <div className="lg:order-2">
              <Panel on={['live']} tab={tab} label="Win chance" className="empty:hidden">
                <WinChance />
              </Panel>
              <Panel on={['live']} tab={tab} label="At the crease">
                <Crease />
              </Panel>
              <Panel on={['live', 'predict']} tab={tab} label="This over">
                <OverStrip />
              </Panel>
              <Panel on={['ask']} tab={tab} label="Ask the match">
                <Ask />
              </Panel>
              <Panel on={['live']} tab={tab} label="Last innings" className="empty:hidden">
                <Summary />
              </Panel>
              {onMatch && (
                <nav aria-label="Match pages" className="flex gap-1 px-4 pt-4 lg:hidden">
                  {MATCH_PAGES.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-current={tab === id ? 'page' : undefined}
                      onClick={() => setTab(id)}
                      className={cn(
                        'min-h-11 flex-1 rounded-xl font-semibold transition-colors',
                        tab === id ? 'bg-lamp text-on-light' : 'bg-panel text-mute',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </nav>
              )}
              <Panel on={['card']} tab={tab} label="Scorecard">
                <Scorecard />
              </Panel>
              <Panel on={['story']} tab={tab} label="Match story">
                <Story />
              </Panel>
              <Panel on={['season']} tab={tab} label="Season">
                <Season />
              </Panel>
            </div>
            <div className="lg:order-3">
              <Panel
                on={['live', 'predict']}
                tab={tab}
                label="Predict the next over"
                className="bg-panel"
              >
                <Predict />
              </Panel>
              <Panel on={['predict']} tab={tab} label="Leaderboard">
                <Leaderboard />
              </Panel>
              <Panel on={['chat']} tab={tab} label="Fan chat">
                <Chat />
              </Panel>
            </div>
            <div className="lg:order-1">
              <Panel on={['live']} tab={tab} label="Ball by ball">
                <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
                  <h2 className="text-lg leading-tight font-extrabold">
                    Ball by ball
                    <span className="block text-sm font-normal text-mute">Commentary by AI</span>
                  </h2>
                  <AlertButton />
                </div>
                <Feed />
              </Panel>
            </div>
          </>
        )}
      </main>
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-deep px-1.5 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="relative grid grid-cols-5">
          <span
            aria-hidden="true"
            style={{ translate: `${TABS.findIndex(({ id }) => id === lit) * 100}%` }}
            className="absolute inset-y-0 left-0 w-1/5 rounded-xl bg-team transition-[translate] duration-300 ease-out"
          />
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={lit === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              className={cn(
                'relative grid min-h-[54px] place-items-center content-center gap-0.5 rounded-xl text-[13px] text-mute transition-colors',
                lit === id && 'font-bold text-on-light',
              )}
            >
              <Icon aria-hidden="true" className="size-6" strokeWidth={1.8} />
              {label}
            </button>
          ))}
        </div>
      </nav>
      <footer className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 px-4 pb-24 text-sm text-mute lg:border-t lg:border-line lg:py-6">
        <a
          href="#behind"
          className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink underline underline-offset-4"
        >
          <Activity aria-hidden="true" className="size-4" /> Behind the scenes
        </a>
        <a
          href="/#tour"
          className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink underline underline-offset-4"
        >
          <Compass aria-hidden="true" className="size-4" /> Take the tour
        </a>
        <span>An invented match with invented players, bowled by our own simulator.</span>
      </footer>
      <Tour />
      <Behind open={behind} onClose={() => setTab(tab)} />
      <LoginDialog />
      <Reel />
      <WhatIf />
      <Announcer />
      <Toaster theme="dark" position="top-center" richColors style={{ fontFamily: 'inherit' }} />
    </MotionConfig>
  );
}

function Panel({
  on,
  tab,
  label,
  className,
  children,
}: {
  on: Tab[];
  tab: Tab;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn('p-4 lg:block lg:px-8 lg:py-5', !on.includes(tab) && 'hidden', className)}
    >
      {children}
    </section>
  );
}

/** The page about how the app works has an address of its own, so that it can be shared. */
function useBehindOpen(): boolean {
  const read = () => location.hash === '#behind';
  const [open, setOpen] = useState(read);
  useEffect(() => {
    const follow = () => setOpen(read());
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  });
  return open;
}

/** The open tab lives in the address, so the back button and shared links work. */
function useTab(): [Tab, (tab: Tab) => void] {
  const read = () => PAGES.find(({ id }) => `#${id}` === location.hash)?.id ?? 'live';
  const [tab, setTab] = useState<Tab>(read);
  useEffect(() => {
    const follow = () => {
      // Those open over this page, which stays as it was.
      if (['#behind', '#tour'].includes(location.hash) || read() === tab) return;
      setTab(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  });
  return [tab, (next) => (location.hash = next)];
}
