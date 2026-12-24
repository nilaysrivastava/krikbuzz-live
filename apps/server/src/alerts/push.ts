import { createECDH, hkdfSync } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { sendNotification, WebPushError } from 'web-push';

/** Where one device can be reached, as its browser describes it. */
export interface Device {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export interface Alert {
  title: string;
  body: string;
  /** An alert replaces the one before it with the same tag, on the phone and while in transit. */
  tag: string;
}
/** `gone` means the fan turned alerts off or removed the app, so the device can be forgotten. */
export type Delivery = 'sent' | 'gone' | 'failed';

export interface Push {
  /** Browsers need this to accept alerts from us and from nobody else. */
  publicKey: string;
  send: (device: Device, alert: Alert) => Promise<Delivery>;
}

/** Push services use this to contact whoever runs the app. */
const CONTACT = 'https://github.com/nilaysrivastava/krikbuzz-live';
/** News of a wicket is not worth delivering to a phone that was off for longer than this. */
const KEEP_TRYING_S = 120;
const TIMEOUT_MS = 5_000;

export function createPush(secret: string, log: FastifyBaseLogger): Push {
  const vapidDetails = { subject: CONTACT, ...signingKey(secret) };
  return {
    publicKey: vapidDetails.publicKey,
    send: async (device, alert) => {
      try {
        await sendNotification(device, JSON.stringify(alert), {
          vapidDetails,
          TTL: KEEP_TRYING_S,
          urgency: 'high',
          topic: alert.tag,
          timeout: TIMEOUT_MS,
        });
        return 'sent';
      } catch (err) {
        const status = err instanceof WebPushError ? err.statusCode : null;
        if (status === 404 || status === 410) return 'gone';
        // The address identifies a device, so log only which service it belongs to.
        const reason = err instanceof Error ? err.message : String(err);
        log.warn({ service: new URL(device.endpoint).hostname, status, reason }, 'Alert not sent');
        return 'failed';
      }
    },
  };
}

/**
 * The key that proves alerts come from us. It is worked out from the server's one secret, so every
 * server has the same key and there is no second secret to look after. The label keeps it separate:
 * knowing this key says nothing about the secret, or about the balls that are seeded from it.
 */
export function signingKey(secret: string): { publicKey: string; privateKey: string } {
  const privateKey = Buffer.from(hkdfSync('sha256', secret, '', 'krikbuzz web push', 32));
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(privateKey);
  return {
    publicKey: pair.getPublicKey('base64url'),
    privateKey: privateKey.toString('base64url'),
  };
}

const SERVICES = [
  'fcm.googleapis.com', // Chrome, Edge on Android, Samsung, Opera
  'push.services.mozilla.com', // Firefox
  'push.apple.com', // Safari
  'notify.windows.com', // Edge on Windows
];

/**
 * Our server sends a request to whatever address a device gives. Without this check, someone could
 * give an address inside our own network and have us call it for them.
 */
export function isPushService(address: string): boolean {
  const url = URL.parse(address);
  if (url?.protocol !== 'https:' || url.port || url.username || url.password) return false;
  return SERVICES.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}
