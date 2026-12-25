import { CircleQuestionMark, ClipboardList, MessageCircle, Radio, Target } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { AlertButton } from './components/AlertButton';
import { Announcer } from './components/Announcer';
import { Ask } from './components/Ask';
import { Chat } from './components/Chat';
import { Crease } from './components/Crease';
import { Feed } from './components/Feed';
import { Header } from './components/Header';
import { Leaderboard } from './components/Leaderboard';
import { LoginDialog } from './components/LoginDialog';
import { OfflineNotice } from './components/OfflineNotice';
import { OverStrip } from './components/OverStrip';
import { Predict } from './components/Predict';
import { Scorecard } from './components/Scorecard';
import { Season } from './components/Season';
import { Stage } from './components/Stage';
import { Summary } from './components/Summary';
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
  { id: 'card', label: 'Card', Icon: ClipboardList },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** Phones show one tab at a time. Large screens show everything at once. */
export function App() {
  const { load, error, view } = useLive();
  const restore = useSession((session) => session.restore);
  const [tab, setTab] = useTab();
  useEffect(() => {
    void load();
    void restore();
  }, [load, restore]);

  return (
    // CSS animations respect a fan's "reduce motion" setting in index.css. This covers the rest.
    <MotionConfig reducedMotion="user">
      <Header />
      <main className="mx-auto pb-24 lg:grid lg:grid-cols-[330px_minmax(0,1fr)_360px] lg:items-start lg:pb-10">
        <Stage compact={tab !== 'live'} />
        {error && (
          <div className="p-4 lg:col-span-3 lg:px-8">
            <Notice onRetry={() => void load()}>{error}</Notice>
          </div>
        )}
        <OfflineNotice />
        {/* With nothing to show, the message above stands alone. */}
        {(view || !error) && (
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
              <Panel on={['card']} tab={tab} label="Scorecard">
                <Scorecard />
              </Panel>
              <Panel on={['card']} tab={tab} label="Season">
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
            style={{ translate: `${TABS.findIndex(({ id }) => id === tab) * 100}%` }}
            className="absolute inset-y-0 left-0 w-1/5 rounded-xl bg-team transition-[translate] duration-300 ease-out"
          />
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              className={cn(
                'relative grid min-h-[54px] place-items-center content-center gap-0.5 rounded-xl text-[13px] text-mute transition-colors',
                tab === id && 'font-bold text-on-light',
              )}
            >
              <Icon aria-hidden="true" className="size-6" strokeWidth={1.8} />
              {label}
            </button>
          ))}
        </div>
      </nav>
      <LoginDialog />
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

/** The open tab lives in the address, so the back button and shared links work. */
function useTab(): [Tab, (tab: Tab) => void] {
  const read = () => TABS.find(({ id }) => `#${id}` === location.hash)?.id ?? 'live';
  const [tab, setTab] = useState<Tab>(read);
  useEffect(() => {
    const follow = () => {
      setTab(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  });
  return [tab, (next) => (location.hash = next)];
}
