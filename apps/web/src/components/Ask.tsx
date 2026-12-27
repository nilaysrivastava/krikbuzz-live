import { Mic, SendHorizontal, Square } from 'lucide-react';
import { motion } from 'motion/react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { type Exchange, useAsk } from '@/lib/ask';
import { IDEAS } from '@/lib/ideas';
import { useLive } from '@/lib/live';
import { cn } from '@/lib/utils';
import { canListen, speak, useVoice } from '@/lib/voice';
import { Button } from '@/ui/button';

/** Questions about this match, typed or spoken. Every answer comes from the stored scorecard. */
export function Ask() {
  const { exchanges, ask, retry } = useAsk();
  const offline = useLive((live) => live.status === 'offline');
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (exchanges.length === 0) return;
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [exchanges]);

  async function send(question: string, aloud = false): Promise<void> {
    if (!question.trim() || offline) return;
    setText('');
    const reply = await ask(question.trim(), aloud);
    if (reply && aloud) speak(reply.answer);
  }
  const voice = useVoice((question) => void send(question, true));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(text);
  };

  return (
    <div className="grid grid-cols-1 h-[max(330px,calc(100svh-326px))] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 lg:h-auto lg:grid-rows-none">
      <div>
        <h2 className="text-lg font-extrabold">Ask the match</h2>
        <p className="text-mute">
          Every answer comes from the scorecard. AI from Google, Cloudflare or Groq may help read
          your question.
        </p>
      </div>
      <div
        ref={list}
        role="log"
        aria-label="Questions and answers"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: lets keyboard users scroll the answers
        tabIndex={0}
        className="flex flex-col gap-3 overflow-y-auto overscroll-contain lg:max-h-80"
      >
        {exchanges.length === 0 ? (
          <Ideas ideas={IDEAS} disabled={offline} onPick={(idea) => void send(idea)} />
        ) : (
          exchanges.map((exchange) => (
            <QuestionAndAnswer
              key={exchange.id}
              exchange={exchange}
              onRetry={() => void retry(exchange.id)}
              onPick={(idea) => void send(idea)}
            />
          ))
        )}
      </div>
      <form onSubmit={submit} className="grid grid-cols-1 gap-2">
        {(voice.listening || voice.problem || offline) && (
          <p
            role="status"
            className={cn('font-semibold', voice.problem ? 'text-out' : 'text-lamp')}
          >
            {offline
              ? 'You can ask again once you are back online.'
              : (voice.problem ?? 'Listening. Ask your question.')}
          </p>
        )}
        <div className="flex gap-2">
          <label htmlFor="ask-text" className="sr-only">
            Your question
          </label>
          <input
            id="ask-text"
            value={voice.listening ? voice.words : text}
            readOnly={voice.listening}
            disabled={offline}
            maxLength={300}
            autoComplete="off"
            enterKeyHint="send"
            placeholder="Who is the top scorer?"
            onChange={(event) => setText(event.target.value)}
            className="h-12 min-w-0 flex-1 rounded-xl border-2 border-line bg-deep px-3.5 text-base placeholder:text-mute/80 focus:border-lamp focus:outline-none disabled:opacity-50"
          />
          {canListen() && (
            <Button
              look="outline"
              aria-label={voice.listening ? 'Stop listening' : 'Ask by voice'}
              aria-pressed={voice.listening}
              disabled={offline}
              onClick={voice.listening ? voice.stop : voice.start}
              className={cn(
                'relative h-12',
                voice.listening && 'border-out bg-out text-on-light hover:border-out',
              )}
            >
              {voice.listening && (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 animate-ping rounded-xl border-2 border-out"
                />
              )}
              {voice.listening ? (
                <Square aria-hidden="true" className="size-5 fill-current" />
              ) : (
                <Mic aria-hidden="true" className="size-5" />
              )}
            </Button>
          )}
          <Button
            type="submit"
            aria-label="Ask"
            disabled={offline || voice.listening || text.trim() === ''}
            className="h-12"
          >
            <SendHorizontal aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </form>
    </div>
  );
}

function QuestionAndAnswer({
  exchange: { question, reply, error },
  onRetry,
  onPick,
}: {
  exchange: Exchange;
  onRetry: () => void;
  onPick: (idea: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <p className="max-w-[88%] justify-self-end rounded-2xl rounded-tr-sm bg-team px-3.5 py-2 wrap-anywhere text-on-light">
        <span className="sr-only">You asked: </span>
        {question}
      </p>
      {error ? (
        <Answer>
          <p className="text-mute">{error}</p>
          <Button look="outline" className="mt-2" onClick={onRetry}>
            Try again
          </Button>
        </Answer>
      ) : !reply ? (
        <Answer>
          <span className="sr-only">Looking it up</span>
          <span aria-hidden="true" className="flex h-6 items-center gap-1.5">
            {[0, 150, 300].map((delay) => (
              <span
                key={delay}
                style={{ animationDelay: `${delay}ms` }}
                className="size-2 animate-bounce rounded-full bg-mute"
              />
            ))}
          </span>
        </Answer>
      ) : (
        <Answer>
          <p className={cn('leading-snug wrap-anywhere', reply.answered && 'font-semibold')}>
            {reply.answer}
          </p>
          {reply.asOf && (
            <p className="mt-1 text-sm text-mute">{`At ${reply.asOf.overs} overs of the ${reply.asOf.innings === 1 ? 'first' : 'second'} innings`}</p>
          )}
          {reply.tryThese && (
            <div className="mt-3">
              <Ideas ideas={reply.tryThese} onPick={onPick} />
            </div>
          )}
        </Answer>
      )}
    </div>
  );
}

const Answer = ({ children }: { children: ReactNode }) => (
  <motion.div
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    className="max-w-[92%] justify-self-start rounded-2xl rounded-tl-sm bg-panel px-3.5 py-2.5"
  >
    {children}
  </motion.div>
);

function Ideas({
  ideas,
  disabled = false,
  onPick,
}: {
  ideas: string[];
  disabled?: boolean;
  onPick: (idea: string) => void;
}) {
  return (
    <ul aria-label="Questions to try" className="flex flex-wrap gap-2">
      {ideas.map((idea) => (
        <li key={idea}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPick(idea)}
            className="min-h-11 rounded-full border-2 border-line bg-deep px-4 text-left font-semibold transition enabled:hover:border-team enabled:active:scale-95 disabled:opacity-50"
          >
            {idea}
          </button>
        </li>
      ))}
    </ul>
  );
}
