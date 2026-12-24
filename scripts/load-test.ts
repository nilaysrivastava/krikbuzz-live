/**
 * Checks the live feed the way a judge would, from outside, knowing only the public contract.
 *
 *   node scripts/load-test.ts http://localhost:3000 [fans] [seconds]
 *
 * Fans connect at once. A third of the way in, one in five disconnects, and they come back later
 * with their last seq. Every fan must get every ball once, in order, each within a second.
 */
const [target = 'http://localhost:3000', fansText = '50', secondsText = '30'] =
  process.argv.slice(2);
const base = target.replace(/\/$/, '');
const fanCount = Number(fansText);
const seconds = Number(secondsText);
const LIMIT_MS = 1_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function get<T>(path: string): Promise<T> {
  return (await (await fetch(base + path)).json()) as T;
}

/** How far the server's clock is ahead of ours, so delays are measured fairly. */
async function clockDifference(): Promise<number> {
  let best = { trip: Number.POSITIVE_INFINITY, ahead: 0 };
  for (let i = 0; i < 8; i++) {
    const sent = Date.now();
    const { now } = await get<{ now: number }>('/api/ready');
    const received = Date.now();
    const trip = received - sent;
    if (trip < best.trip) best = { trip, ahead: now - (sent + received) / 2 };
  }
  console.log(`Fastest round trip ${best.trip} ms, server clock ${best.ahead.toFixed(0)} ms ahead`);
  return best.ahead;
}

class Fan {
  readonly seqs: number[] = [];
  readonly delays: number[] = [];
  readonly problems: string[] = [];
  reconnects = 0;
  private socket: WebSocket | null = null;
  private readonly start: number;
  private readonly ahead: number;
  private wanted = false;

  constructor(start: number, ahead: number) {
    this.start = start;
    this.ahead = ahead;
  }

  connect(): void {
    this.wanted = true;
    const since = this.seqs.at(-1) ?? this.start;
    let caughtUpTo = Number.POSITIVE_INFINITY;
    const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
    this.socket = socket;
    socket.addEventListener('message', ({ data }) => {
      const received = Date.now() + this.ahead;
      const message = JSON.parse(String(data));
      if (message.type === 'hello') caughtUpTo = message.lastSeq;
      if (message.type === 'gap') this.problems.push(`gap ${message.from} to ${message.to}`);
      if (message.type !== 'ball') return;
      const expected = this.seqs.at(-1);
      if (expected !== undefined && message.seq !== expected + 1) {
        this.problems.push(`got ${message.seq} after ${expected}`);
      }
      this.seqs.push(message.seq);
      // Replayed balls are old by definition, so only live ones are timed.
      if (message.seq > caughtUpTo) this.delays.push(received - Date.parse(message.at));
    });
    const comeBack = async () => {
      if (!this.wanted || this.socket !== socket) return;
      this.socket = null;
      this.reconnects += 1;
      await sleep(200 + Math.random() * 300);
      if (this.wanted) this.connect();
    };
    socket.addEventListener('close', comeBack);
    // Browsers always report a close after an error. Node does not if the connection was refused.
    socket.addEventListener('error', comeBack);
  }

  leave(): void {
    this.wanted = false;
    this.socket?.close();
  }
}

const ahead = await clockDifference();
const { match } = await get<{ match: { lastSeq: number } }>('/api/matches/demo');
// Most fans join now. One in five asks for the match from its first ball.
const fans = Array.from(
  { length: fanCount },
  (_, index) => new Fan(index % 5 === 0 ? 0 : match.lastSeq, ahead),
);
console.log(`${fanCount} fans watching for ${seconds} s, starting at ball ${match.lastSeq}`);

const droppers = fans.filter((_, index) => index % 5 === 1);
for (const fan of fans) fan.connect();
await sleep((seconds * 1000) / 3);
for (const fan of droppers) fan.leave();
await sleep((seconds * 1000) / 3);
for (const fan of droppers) fan.connect();
await sleep((seconds * 1000) / 3);

const latest = Math.max(...fans.map((fan) => fan.seqs.at(-1) ?? 0));
await sleep(1_000);
for (const fan of fans) fan.leave();

const delays = fans.flatMap((fan) => fan.delays).sort((a, b) => a - b);
const at = (share: number) => Math.round(delays[Math.floor((delays.length - 1) * share)] ?? 0);
const behind = fans.filter((fan) => (fan.seqs.at(-1) ?? 0) < latest).length;
const problems = fans.flatMap((fan) => fan.problems);
const late = delays.filter((delay) => delay >= LIMIT_MS).length;
const dropped = fans.reduce((sum, fan) => sum + fan.reconnects, 0);

console.log(`Balls        ${latest - match.lastSeq} live, ${delays.length} timed deliveries`);
console.log(`Delay        median ${at(0.5)} ms, 95% ${at(0.95)} ms, slowest ${at(1)} ms`);
console.log(`Late         ${late} at or over ${LIMIT_MS} ms`);
console.log(`Missing      ${behind} fans did not reach the last ball`);
console.log(`Order        ${problems.length} problems ${problems.slice(0, 5).join('; ')}`);
console.log(`Reconnects   ${droppers.length} planned, ${dropped} forced by the server`);

const passed = delays.length > 0 && late === 0 && behind === 0 && problems.length === 0;
console.log(passed ? 'PASS' : 'FAIL');
process.exit(passed ? 0 : 1);
