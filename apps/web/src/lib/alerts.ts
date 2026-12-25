import { toast } from 'sonner';
import { create } from 'zustand';
import { api, messageOf } from './api.ts';
import { useSession } from './session.ts';
import { MATCH_ID, MATCH_PATH } from './which.ts';

const RUN_KEY = MATCH_ID === 'demo' ? 'krikbuzz.alerts' : `krikbuzz.alerts.${MATCH_ID}`;

interface AlertStore {
  /** Alerts are for one match. This is the one they were turned on for. */
  run: number | null;
  busy: boolean;
  turnOn: () => Promise<void>;
  turnOff: () => Promise<void>;
}

export const useAlerts = create<AlertStore>()((set) => ({
  run: allowed() ? readRun() : null,
  busy: false,
  turnOn: async () => {
    // Ask while the tap is fresh. Browsers refuse to ask later, such as after signing in.
    if ((await Notification.requestPermission()) !== 'granted') {
      toast.error('Notifications are blocked. Allow them for this site in your browser settings.');
      return;
    }
    useSession.getState().withLogin('to get wicket alerts', async () => {
      set({ busy: true });
      try {
        const { publicKey } = await api<{ publicKey: string }>('GET', `${MATCH_PATH}/alerts`);
        const device = await subscribe(publicKey);
        const { alerts } = await api<{ alerts: { run: number } }>(
          'POST',
          `${MATCH_PATH}/alerts`,
          device,
        );
        set({ run: alerts.run });
        writeRun(alerts.run);
        toast.success('You will hear about every wicket until this match ends.');
      } catch (error) {
        toast.error(
          error instanceof DOMException
            ? 'This browser could not turn on alerts. Try another one.'
            : messageOf(error),
        );
      } finally {
        set({ busy: false });
      }
    });
  },
  turnOff: async () => {
    set({ run: null });
    writeRun(null);
    const worker = await navigator.serviceWorker.ready;
    const device = await worker.pushManager.getSubscription();
    if (!device) return;
    // Cancelling it here is enough: the push service then tells our server that the device has gone.
    void api('DELETE', `${MATCH_PATH}/alerts`, { endpoint: device.endpoint }).catch(() => {});
    await device.unsubscribe();
  },
}));

// The next person to use this device did not ask for alerts.
useSession.subscribe((now, before) => {
  if (before.user && !now.user && useAlerts.getState().run !== null) {
    void useAlerts.getState().turnOff();
  }
});

/** iPhones offer alerts only to apps that have been added to the Home Screen. */
export function alertSupport(): 'yes' | 'install-first' | 'no' {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return 'no';
  if ('PushManager' in window && 'Notification' in window) return 'yes';
  const apple = /iPhone|iPad/.test(navigator.userAgent) || navigator.platform === 'iPhone';
  const installed = matchMedia('(display-mode: standalone)').matches;
  return apple && !installed ? 'install-first' : 'no';
}

/** Asks the browser for this device's address. `publicKey` makes sure only our server can use it. */
async function subscribe(publicKey: string): Promise<PushSubscriptionJSON> {
  const { pushManager } = await navigator.serviceWorker.ready;
  const base64 = publicKey.replaceAll('-', '+').replaceAll('_', '/');
  const options = {
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
  };
  try {
    return (await pushManager.subscribe(options)).toJSON();
  } catch (error) {
    // The device has an address made for an older key. Replace it.
    const old = await pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return (await pushManager.subscribe(options)).toJSON();
  }
}

function allowed(): boolean {
  return 'Notification' in window && Notification.permission === 'granted';
}
function readRun(): number | null {
  try {
    return Number(localStorage.getItem(RUN_KEY)) || null;
  } catch {
    return null;
  }
}
function writeRun(run: number | null): void {
  try {
    if (run === null) localStorage.removeItem(RUN_KEY);
    else localStorage.setItem(RUN_KEY, String(run));
  } catch {}
}
