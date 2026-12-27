import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Standing } from '../ai/backup.ts';
import type { Bus } from '../live/bus.ts';

const EVERY_MS = 2_000;
/** A copy that has been quiet for longer than this has stopped. */
const FRESH_MS = 6_000;
const PREFIX = '{"type":"server"';

export interface ServerReport {
  id: string;
  name: string;
  /** The commit it was built from. */
  release: string;
  leader: boolean;
  fans: number;
  startedAt: string;
  /** The longest anything waited its turn in this process lately, in milliseconds. */
  busyMs: number;
  /** The language models it can ask, in order. */
  models: Standing[];
}

/**
 * Knows which copies of the app are running. Each announces itself over the bus every two seconds,
 * and all of them listen. So any copy can answer for all, and one that crashes drops off the list.
 */
export class Fleet {
  leader = false;
  private readonly known = new Map<string, { report: ServerReport; at: number }>();
  private readonly timer: NodeJS.Timeout;
  private readonly delay = monitorEventLoopDelay({ resolution: 20 });

  constructor(options: {
    bus: Bus;
    name: string;
    release: string;
    fans: () => number;
    models?: () => Standing[];
  }) {
    const { bus, name, release, fans, models = () => [] } = options;
    const id = randomUUID();
    const startedAt = new Date().toISOString();
    bus.onMessage((message) => {
      if (!message.startsWith(PREFIX)) return;
      const { type: _, ...report } = JSON.parse(message);
      // During a release, the copy from before may not mention its models.
      this.known.set(report.id, { report: { models: [], ...report }, at: Date.now() });
    });
    this.delay.enable();
    const announce = () => {
      const busyMs = Math.max(0, Math.round(this.delay.max / 1e6) - 20);
      this.delay.reset();
      const report: ServerReport = {
        id,
        name,
        release,
        leader: this.leader,
        fans: fans(),
        startedAt,
        busyMs,
        models: models(),
      };
      bus.publish(JSON.stringify({ type: 'server', ...report }));
    };
    announce();
    this.timer = setInterval(announce, EVERY_MS);
  }

  /** The copies running now, by name. */
  list(): ServerReport[] {
    for (const [id, { at }] of this.known) {
      if (Date.now() - at > FRESH_MS) this.known.delete(id);
    }
    return [...this.known.values()]
      .map(({ report }) => report)
      .sort((a, b) => a.name.localeCompare(b.name) || a.startedAt.localeCompare(b.startedAt));
  }

  close(): void {
    clearInterval(this.timer);
    this.delay.disable();
  }
}
