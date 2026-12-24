import { Bell, BellRing } from 'lucide-react';
import { toast } from 'sonner';
import { alertSupport, useAlerts } from '@/lib/alerts';
import { useLive } from '@/lib/live';
import { cn } from '@/lib/utils';

export function AlertButton() {
  const { run, busy, turnOn, turnOff } = useAlerts();
  const current = useLive((live) => live.view?.run);
  const offline = useLive((live) => live.status === 'offline');
  const support = alertSupport();
  if (support === 'no' || current === undefined) return null;
  // Goes back to off by itself when the next match starts.
  const on = run !== null && run >= current;
  const Icon = on ? BellRing : Bell;

  function press(): void {
    if (support === 'install-first') {
      toast.info('Add this page to your Home Screen first: tap Share, then Add to Home Screen.', {
        duration: 8_000,
      });
    } else void (on ? turnOff() : turnOn());
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={busy || offline}
      onClick={press}
      className={cn(
        'flex min-h-11 items-center gap-2 rounded-xl border-2 px-3.5 text-sm font-bold transition-colors disabled:opacity-50',
        on ? 'border-team bg-team text-on-light' : 'border-line bg-deep hover:border-team',
      )}
    >
      <Icon aria-hidden="true" className="size-4.5" />
      Wicket alerts
    </button>
  );
}
