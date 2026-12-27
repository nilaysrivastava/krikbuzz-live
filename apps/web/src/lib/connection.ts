export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

interface Options {
  matchId: string;
  /** The last seq we have, or 0 to start from the first ball of the match. */
  since: () => number;
  /** Whether balls should be coming. If not, silence is not a sign of a dead connection. */
  expectsBalls: () => boolean;
  // biome-ignore lint/suspicious/noExplicitAny: parsed JSON, checked by its `type`
  onMessage: (message: any) => void;
  onStatus: (status: ConnectionStatus) => void;
}

/** Balls come every 2.5 s, so this much silence means the connection has died without saying so. */
const SILENCE_MS = 9_000;
const LONGEST_WAIT_MS = 10_000;
/** A release or a weak signal costs a try or two. After this many, tell the fan. */
const OFFLINE_AFTER = 3;

/** Keeps one WebSocket open, however often the network drops. */
export class LiveConnection {
  private readonly options: Options;
  private socket: WebSocket | null = null;
  private attempts = 0;
  private lastHeard = 0;
  /** No connection before this time, because the fan pulled the plug. */
  private cutUntil = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;
  private stopped = true;

  constructor(options: Options) {
    this.options = options;
  }

  start(): void {
    if (!this.stopped) {
      this.now();
      return;
    }
    this.stopped = false;
    this.watch = setInterval(() => {
      const open = this.socket?.readyState === WebSocket.OPEN;
      const silent = Date.now() - this.lastHeard > SILENCE_MS;
      if (open && silent && this.options.expectsBalls()) this.reconnect();
    }, 2_000);
    window.addEventListener('online', this.now);
    window.addEventListener('offline', this.lost);
    document.addEventListener('visibilitychange', this.now);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.watch);
    window.removeEventListener('online', this.now);
    window.removeEventListener('offline', this.lost);
    document.removeEventListener('visibilitychange', this.now);
    this.drop();
  }

  /** Starts again from whatever `since` now says. */
  reconnect(): void {
    this.drop();
    this.later();
  }

  /** Drops the connection on purpose and stays away for a while, as a lost signal would. */
  cut(ms: number): void {
    if (this.stopped) return;
    this.cutUntil = Date.now() + ms;
    this.drop();
    this.options.onStatus('offline');
    clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      this.cutUntil = 0;
      this.attempts = 1;
      this.connect();
    }, ms);
  }

  private get isCut(): boolean {
    return Date.now() < this.cutUntil;
  }

  /** The network is back, or the fan has come back to the tab. Do not make them wait. */
  private readonly now = (): void => {
    if (this.stopped || this.isCut || document.hidden) return;
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
    clearTimeout(this.retry);
    this.connect();
  };

  /** The device says the network has gone, which is sooner than the socket would notice. */
  private readonly lost = (): void => {
    if (!this.isCut) this.reconnect();
  };

  private trouble(): ConnectionStatus {
    return this.attempts >= OFFLINE_AFTER || !navigator.onLine ? 'offline' : 'reconnecting';
  }

  private connect(): void {
    const { matchId, since, onMessage, onStatus } = this.options;
    onStatus(this.attempts === 0 && navigator.onLine ? 'connecting' : this.trouble());
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const query = new URLSearchParams({ matchId, since: String(since()) });
    const socket = new WebSocket(`${scheme}://${location.host}/ws?${query}`);
    this.socket = socket;
    this.lastHeard = Date.now();

    socket.addEventListener('message', ({ data }) => {
      if (this.socket !== socket) return;
      this.lastHeard = Date.now();
      const message = JSON.parse(String(data));
      if (message.type === 'hello') {
        this.attempts = 0;
        onStatus('live');
      }
      onMessage(message);
    });
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.later();
    });
  }

  /** Waits longer after each failure, by a random amount so that fans do not all return at once. */
  private later(): void {
    if (this.stopped) return;
    this.attempts += 1;
    this.options.onStatus(this.trouble());
    const longest = Math.min(LONGEST_WAIT_MS, 400 * 2 ** (this.attempts - 1));
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), longest * (0.5 + Math.random() / 2));
  }

  private drop(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }
}
