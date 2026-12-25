import { LoaderCircle, SendHorizontal } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, messageOf } from '@/lib/api';
import { useChat } from '@/lib/chat';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';
import { Notice, Skeleton } from '@/ui/states';

export function Chat() {
  const { messages, outgoing, error, load, send } = useChat();
  const { user, withLogin } = useSession();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);

  useEffect(() => {
    void load();
  }, [load]);
  // Follow new messages, unless the fan has scrolled up to read older ones.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when messages change
  useEffect(() => {
    if (atBottom.current) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages, outgoing]);
  // Also when the box changes size: a phone opens this tab, or an error takes some of the room.
  const watchSize = useCallback((box: HTMLOListElement | null) => {
    list.current = box;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) box.scrollTo({ top: box.scrollHeight });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  function submit(event: FormEvent): void {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    withLogin('to join the chat', async () => {
      setText('');
      setProblem(null);
      atBottom.current = true;
      try {
        await send(message);
      } catch (failure) {
        // Back into the box, to be changed and sent again, unless the next one is being written.
        setText((now) => now || message);
        const blocked = failure instanceof ApiError && failure.code === 'MESSAGE_BLOCKED';
        setProblem(
          blocked ? 'That breaks the chat rules. Keep it about the cricket.' : messageOf(failure),
        );
      }
    });
  }

  return (
    <div className="grid h-[max(330px,calc(100svh-326px))] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 lg:h-[540px]">
      <div>
        <h2 className="text-lg font-extrabold">Fan chat</h2>
        <p className="text-mute">Be kind. Google’s AI may check messages.</p>
      </div>
      {error ? (
        <Notice onRetry={() => void load()}>{error}</Notice>
      ) : !messages ? (
        <Skeleton className="h-full" />
      ) : (
        <ol
          ref={watchSize}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: lets keyboard users scroll the messages
          tabIndex={0}
          aria-label="Messages"
          onScroll={({ currentTarget: box }) => {
            atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
          }}
          className="flex flex-col gap-2 overflow-y-auto overscroll-contain"
        >
          {messages.length + outgoing.length === 0 && (
            <li className="m-auto max-w-56 text-center text-mute">
              Quiet in the stands. Say something to get it started.
            </li>
          )}
          {messages.map((message) => {
            const mine = message.user.id === user?.id;
            return (
              <li
                key={message.id}
                className={cn(
                  'max-w-[88%] rounded-2xl px-3.5 py-2',
                  mine
                    ? 'self-end rounded-tr-sm bg-team text-on-light'
                    : 'self-start rounded-tl-sm bg-panel',
                )}
              >
                <b className={cn('block text-sm font-semibold', !mine && 'text-mute')}>
                  {mine ? 'You' : message.user.name}
                </b>
                <span className="wrap-anywhere">{message.text}</span>
              </li>
            );
          })}
          {outgoing.map(({ key, text: waiting }) => (
            <li
              key={key}
              className="max-w-[88%] self-end rounded-2xl rounded-tr-sm bg-team/55 px-3.5 py-2 text-ink"
            >
              <span className="flex items-center gap-1.5 text-sm">
                <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> Checking
              </span>
              <span className="wrap-anywhere">{waiting}</span>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={submit} className="grid gap-2">
        {problem && (
          <p id="chat-problem" role="alert" className="font-semibold text-out">
            {problem}
          </p>
        )}
        <div className="flex gap-2">
          <label htmlFor="chat-text" className="sr-only">
            Your message
          </label>
          <input
            id="chat-text"
            value={text}
            maxLength={300}
            autoComplete="off"
            enterKeyHint="send"
            placeholder="Say something to the stands"
            onChange={(event) => setText(event.target.value)}
            aria-describedby={problem ? 'chat-problem' : undefined}
            aria-invalid={problem !== null}
            className="h-12 min-w-0 flex-1 rounded-xl border-2 border-line bg-deep px-3.5 text-base placeholder:text-mute/80 focus:border-lamp focus:outline-none"
          />
          <Button type="submit" aria-label="Send" disabled={text.trim() === ''} className="h-12">
            <SendHorizontal aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </form>
    </div>
  );
}
