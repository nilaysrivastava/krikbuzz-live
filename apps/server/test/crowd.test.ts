import { afterEach, expect, test, vi } from 'vitest';
import type { Bus } from '../src/live/bus.ts';
import { Crowd } from '../src/live/crowd.ts';

/** Delivers at once, so that a test with a fake clock has nothing to wait for. */
class InstantBus implements Bus {
  readonly healthy = true;
  readonly sent: string[] = [];
  private readonly handlers: ((message: string) => void)[] = [];
  publish(message: string): void {
    this.sent.push(message);
    for (const handler of this.handlers) handler(message);
  }
  onMessage(handler: (message: string) => void): void {
    this.handlers.push(handler);
  }
  async close(): Promise<void> {}
}

afterEach(() => vi.useRealTimers());

test('adds up the fans on every server, match by match', () => {
  const bus = new InstantBus();
  const [a, b] = [new Crowd(bus), new Crowd(bus)];
  a.report('demo', 3);
  b.report('demo', 4);
  b.report('other', 1);
  expect([a.watching('demo'), b.watching('demo'), a.watching('other')]).toEqual([7, 7, 1]);
  a.report('demo', 1);
  expect(b.watching('demo')).toBe(5);
  expect(a.watching('nothing')).toBe(0);
});

test('stops counting a server that goes quiet', () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const bus = new InstantBus();
  const [a, b] = [new Crowd(bus), new Crowd(bus)];
  a.report('demo', 3);
  vi.setSystemTime(1_004_000);
  b.report('demo', 4);
  expect(b.watching('demo')).toBe(7);
  vi.setSystemTime(1_006_500);
  expect(b.watching('demo')).toBe(4);
});

test('someone is here while they watch, and for a minute after they fetch the match', () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const bus = new InstantBus();
  const [a, b] = [new Crowd(bus), new Crowd(bus)];
  expect(b.isHere('demo')).toBe(false);
  a.visit('demo');
  expect(b.isHere('demo')).toBe(true);
  expect(b.watching('demo')).toBe(0);
  vi.setSystemTime(1_061_000);
  expect(b.isHere('demo')).toBe(false);
  a.report('demo', 1);
  expect(b.isHere('demo')).toBe(true);
});

test('a busy API does not flood the bus with visits', () => {
  const bus = new InstantBus();
  const crowd = new Crowd(bus);
  for (let i = 0; i < 100; i++) crowd.visit('demo');
  expect(bus.sent).toHaveLength(1);
});
