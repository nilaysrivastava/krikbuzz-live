import { useState } from 'react';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api';
import { useSession } from '@/lib/session';
import { linkTo, MATCH_PATH } from '@/lib/which';
import { Button } from '@/ui/button';

/** For a match that has no balls yet. An admin starts it, and the first ball follows within a second. */
export function NotStarted({ title, overs }: { title: string; overs: number }) {
  const admin = useSession((session) => session.user?.role === 'admin');
  const [busy, setBusy] = useState(false);
  async function start(): Promise<void> {
    setBusy(true);
    try {
      await api('POST', `${MATCH_PATH}/simulate`);
      toast.success('Here we go. The first ball is on its way.');
    } catch (error) {
      toast.error(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <section className="mx-auto max-w-md p-6 text-center lg:col-span-3 lg:py-12">
      <h2 className="text-2xl font-extrabold">{title}</h2>
      <p className="mt-2 text-mute">
        {`${overs} overs a side. It has not started yet. An admin starts this one, and this page will come alive by itself.`}
      </p>
      <div className="mt-5 grid gap-2.5">
        {admin && (
          <Button look="team" className="h-12" disabled={busy} onClick={() => void start()}>
            {busy ? 'Starting…' : 'Start the match'}
          </Button>
        )}
        <a
          href={linkTo('demo')}
          className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-line font-bold hover:border-mute"
        >
          Watch the match that never stops
        </a>
      </div>
    </section>
  );
}
