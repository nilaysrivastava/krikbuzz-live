import type { WebSocket } from 'ws';

/** If a fan is this far behind, about ten minutes of balls, their connection cannot keep up. */
const MAX_UNSENT_BYTES = 256 * 1024;
/** The feed is one-way. A few messages from a fan are ignored, but a stream of them is not a fan. */
const MAX_RECEIVED = 100;
/** Close code for "you broke the rules". */
const POLICY_VIOLATION = 1008;

/** One fan's connection. */
export class Client {
  /** Becomes true once the fan has every ball so far. Until then, broadcasts skip them. */
  live = false;
  /** Cleared before each ping and set by the reply, to spot connections that died silently. */
  answered = true;
  private readonly socket: WebSocket;
  private readonly onSent: (bytes: number) => void;
  private received = 0;

  /** `onSent` hears how much was sent, to count it against the fan's address. */
  constructor(socket: WebSocket, onSent: (bytes: number) => void = () => {}) {
    this.socket = socket;
    this.onSent = onSent;
    socket.on('message', () => {
      this.received += 1;
      if (this.received === MAX_RECEIVED) socket.close(POLICY_VIOLATION, 'This feed is one-way');
      // Someone still sending is not going to close politely.
      if (this.received > MAX_RECEIVED * 2) socket.terminate();
    });
    socket.on('pong', () => {
      this.answered = true;
    });
  }

  get open(): boolean {
    return this.socket.readyState === this.socket.OPEN;
  }

  send(message: string): void {
    if (!this.open) return;
    if (this.socket.bufferedAmount > MAX_UNSENT_BYTES) {
      // Memory would fill with messages for one slow phone. Cut it off: when it reconnects with
      // its last seq it gets everything it missed.
      this.socket.terminate();
      return;
    }
    this.onSent(message.length);
    this.socket.send(message);
  }

  /**
   * Sends an empty frame, which browsers and other clients ignore. It is there for the network: if
   * the ball sent just before was lost on the way, the phone now receives something after a gap and
   * says so. Measured with 1% of packets lost between India and Sydney, a lost ball then arrives
   * after 0.52 s. With nothing following it, that takes 0.63 to 0.74 s.
   */
  nudge(): void {
    if (this.open && this.live) this.socket.pong();
  }

  /** Sends, then waits until the data has left this process. Used to pace long replays. */
  sendAndWait(message: string): Promise<void> {
    if (!this.open) return Promise.resolve();
    this.onSent(message.length);
    return new Promise((resolve) => this.socket.send(message, () => resolve()));
  }

  checkAlive(): void {
    if (!this.answered) {
      this.socket.terminate();
      return;
    }
    this.answered = false;
    if (this.open) this.socket.ping();
  }

  close(code: number, reason: string): void {
    this.socket.close(code, reason);
  }
}
