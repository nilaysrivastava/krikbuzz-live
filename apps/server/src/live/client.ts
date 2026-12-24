import type { WebSocket } from 'ws';

/** If a fan is this far behind, their connection cannot keep up. */
const MAX_UNSENT_BYTES = 2 * 1024 * 1024;

/** One fan's connection. */
export class Client {
  /** Becomes true once the fan has every ball so far. Until then, broadcasts skip them. */
  live = false;
  /** Cleared before each ping and set by the reply, to spot connections that died silently. */
  answered = true;
  private readonly socket: WebSocket;

  constructor(socket: WebSocket) {
    this.socket = socket;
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
    this.socket.send(message);
  }

  /** Sends, then waits until the data has left this process. Used to pace long replays. */
  sendAndWait(message: string): Promise<void> {
    if (!this.open) return Promise.resolve();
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
