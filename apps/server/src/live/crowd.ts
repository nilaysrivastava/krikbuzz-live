import { randomUUID } from 'node:crypto';
import type { Bus } from './bus.ts';

/** Counts older than this come from a server that has stopped. */
const FRESH_MS = 6_000;
/** Someone reading the match through the REST API counts as here for this long. */
const VISIT_MS = 60_000;
const REPORT_VISIT_EVERY_MS = 5_000;
const PREFIX = '{"type":"crowd"';

interface Report {
  type: 'crowd';
  matchId: string;
  server: string;
  /** Open connections, or null when this only says that someone fetched the match. */
  count: number | null;
}

/**
 * Knows how many fans are watching each match, across every server.
 *
 * Servers tell each other their own counts over the bus every couple of seconds. Nothing is stored,
 * so a server that crashes leaves no wrong number behind.
 */
export class Crowd {
  private readonly bus: Bus;
  private readonly server = randomUUID();
  private readonly counts = new Map<string, Map<string, { count: number; at: number }>>();
  private readonly visits = new Map<string, number>();

  constructor(bus: Bus) {
    this.bus = bus;
    bus.onMessage((message) => {
      if (message.startsWith(PREFIX)) this.hear(JSON.parse(message));
    });
  }

  /** Tells every server how many fans this one has. */
  report(matchId: string, count: number | null): void {
    const report: Report = { type: 'crowd', matchId, server: this.server, count };
    this.bus.publish(JSON.stringify(report));
  }

  /** Notes that someone fetched the match without a live connection. */
  visit(matchId: string): void {
    if (Date.now() - (this.visits.get(matchId) ?? 0) > REPORT_VISIT_EVERY_MS) {
      this.report(matchId, null);
    }
  }

  watching(matchId: string): number {
    let total = 0;
    for (const { count, at } of this.counts.get(matchId)?.values() ?? []) {
      if (Date.now() - at < FRESH_MS) total += count;
    }
    return total;
  }

  /** Whether anyone would see something new. If not, there is no point paying a model to write it. */
  isHere(matchId: string): boolean {
    const visited = Date.now() - (this.visits.get(matchId) ?? 0) < VISIT_MS;
    return visited || this.watching(matchId) > 0;
  }

  private hear({ matchId, server, count }: Report): void {
    if (count === null) {
      this.visits.set(matchId, Date.now());
      return;
    }
    const servers = this.counts.get(matchId) ?? new Map();
    servers.set(server, { count, at: Date.now() });
    // Each release brings servers with new ids, so forget the ones that have gone.
    for (const [id, { at }] of servers) if (Date.now() - at > FRESH_MS) servers.delete(id);
    this.counts.set(matchId, servers);
  }
}
