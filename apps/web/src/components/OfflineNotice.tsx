import { CloudOff } from 'lucide-react';
import { useLive } from '@/lib/live';

/** Says plainly that the score may be old, and how old. */
export function OfflineNotice() {
  const offline = useLive((live) => live.status === 'offline');
  const last = useLive((live) => live.view?.balls.at(-1));
  if (!offline || !last) return null;
  return (
    <p
      role="status"
      className="flex items-center gap-3 bg-lamp px-4 py-2.5 font-semibold text-on-light lg:col-span-3 lg:px-8"
    >
      <CloudOff aria-hidden="true" className="size-5 flex-none" />
      {`You're offline. This is the score at ${clock(new Date(last.at))}.`}
    </p>
  );
}

function clock(at: Date): string {
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString([], {
    hour: 'numeric',
    minute: '2-digit',
    ...(!today && { day: 'numeric', month: 'short' }),
  });
}
