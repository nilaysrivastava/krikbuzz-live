import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type ConnectionStatus, LiveConnection } from '../src/lib/connection.ts';
import { verdictOf } from '../src/lib/recovery.ts';

/** Just enough of a browser: a page, a network, and sockets that do what the test says. */
class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSocket.all.push(this);
  }
  close(): void {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
  say(message: object): void {
    this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(message) }));
  }
}

let page: EventTarget & { hidden?: boolean };
let connection: LiveConnection;
let statuses: ConnectionStatus[];
let last: number;
const sockets = () => FakeSocket.all;
const newest = () => sockets().at(-1) as FakeSocket;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('location', { protocol: 'https:', host: 'example.test' });
  vi.stubGlobal('WebSocket', FakeSocket);
  statuses = [];
  last = 40;
  connection = new LiveConnection({
    matchId: 'demo',
    since: () => last,
    expectsBalls: () => true,
    onMessage: ({ seq }) => {
      if (seq) last = seq;
    },
    onStatus: (status) => statuses.push(status),
  });
  connection.start();
  newest().say({ type: 'hello', lastSeq: 40 });
});
afterEach(() => {
  connection.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('pulling the plug really cuts the connection, and it stays cut', () => {
  const before = newest();
  connection.cut(10_000);
  expect(before.readyState).toBe(3);
  expect(statuses.at(-1)).toBe('offline');
  // Nothing on the page may quietly reconnect in the meantime.
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('offline'));
  page.dispatchEvent(new Event('visibilitychange'));
  connection.start();
  vi.advanceTimersByTime(9_900);
  expect(sockets()).toHaveLength(1);
});

test('a ball that arrives on the old connection after the cut is ignored', () => {
  const before = newest();
  connection.cut(10_000);
  before.say({ type: 'ball', seq: 41 });
  expect(last).toBe(40);
});

test('after the cut it asks for everything after the last ball it had', () => {
  connection.cut(10_000);
  vi.advanceTimersByTime(10_000);
  expect(sockets()).toHaveLength(2);
  expect(newest().url).toBe('wss://example.test/ws?matchId=demo&since=40');
  expect(statuses.at(-1)).toBe('reconnecting');
  newest().say({ type: 'hello', lastSeq: 44 });
  expect(statuses.at(-1)).toBe('live');
  // From here on, a real loss of signal is handled as always.
  window.dispatchEvent(new Event('offline'));
  vi.advanceTimersByTime(1_000);
  expect(sockets()).toHaveLength(3);
});

test('keeps trying if the first try after the cut fails', () => {
  connection.cut(10_000);
  vi.advanceTimersByTime(10_000);
  newest().close();
  vi.advanceTimersByTime(1_000);
  expect(sockets()).toHaveLength(3);
  expect(newest().url).toContain('since=40');
});

test('counts what came back honestly', () => {
  expect(verdictOf(40, 44, [41, 42, 43, 44])).toEqual({
    missed: 4,
    recovered: 4,
    repeated: 0,
    inOrder: true,
  });
  expect(verdictOf(40, 44, [41, 43, 44])).toMatchObject({ missed: 4, recovered: 3 });
  expect(verdictOf(40, 44, [41, 42, 42, 43, 44])).toMatchObject({ repeated: 1, inOrder: false });
  expect(verdictOf(40, 44, [41, 43, 42, 44])).toMatchObject({ recovered: 4, inOrder: false });
  // Balls from before and after the cut are not part of it.
  expect(verdictOf(40, 42, [39, 40, 41, 42, 43])).toMatchObject({ missed: 2, recovered: 2 });
  expect(verdictOf(40, 40, [])).toMatchObject({ missed: 0, recovered: 0, inOrder: true });
});
