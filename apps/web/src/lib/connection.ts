export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting';

interface Options {
  matchId: string;
  /** The last seq we have, or 0 to start from the first ball of the match. */
  since: () => number;
  // biome-ignore lint/suspicious/noExplicitAny: parsed JSON, checked by its `type`
  onMessage: (message: any) => void;
  onStatus: (status: ConnectionStatus) => void;
}

/** Balls come every 2.5 s, so this much silence means the connection has died without saying so. */
const SILENCE_MS = 9_000;
const LONGEST_WAIT_MS = 10_000;

/** Keeps one WebSocket open, however often the network drops. */
export class LiveConnection {
  private readonly options: Options;
  private socket: WebSocket | null = null;
  private attempts = 0;
  private lastHeard = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;
  private stopped = true;

  constructor(options: Options) {
    this.options = options;
  }

  start(): void {
    this.stopped = false;
    this.watch = setInterval(() => {
      const open = this.socket?.readyState === WebSocket.OPEN;
      if (open && Date.now() - this.lastHeard > SILENCE_MS) this.reconnect();
    }, 2_000);
    window.addEventListener('online', this.now);
    document.addEventListener('visibilitychange', this.now);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.watch);
    window.removeEventListener('online', this.now);
    document.removeEventListener('visibilitychange', this.now);
    this.drop();
  }

  /** Starts again from whatever `since` now says. */
  reconnect(): void {
    this.drop();
    this.later();
  }

  /** The network is back, or the fan has come back to the tab. Do not make them wait. */
  private readonly now = (): void => {
    if (this.stopped || document.hidden) return;
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
    clearTimeout(this.retry);
    this.connect();
  };

  private connect(): void {
    const { matchId, since, onMessage, onStatus } = this.options;
    onStatus(this.attempts === 0 ? 'connecting' : 'reconnecting');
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
    this.options.onStatus('reconnecting');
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
