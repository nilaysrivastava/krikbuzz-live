import type { Ball } from '@/lib/match';

export type BallKind = 'wicket' | 'six' | 'four' | 'extra' | 'dot' | 'run';

export function kindOf(ball: Ball): BallKind {
  if (ball.wicket) return 'wicket';
  if (ball.runsBat === 6) return 'six';
  if (ball.runsBat === 4) return 'four';
  if (ball.extras) return 'extra';
  return ball.runs === 0 ? 'dot' : 'run';
}

/** Colour is never the only sign: every ball also carries its letter or number. */
export const KIND_COLOURS: Record<BallKind, string> = {
  wicket: 'bg-out text-on-light',
  six: 'bg-lamp text-on-light',
  four: 'bg-ink text-on-light',
  extra: 'bg-panel text-ink',
  dot: 'bg-panel text-mute',
  run: 'bg-panel text-ink',
};

export const symbolOf = (ball: Ball) => (ball.symbol === '.' ? '•' : ball.symbol);

/** The ball in words, for screen readers and the feed. */
export function describe(ball: Ball): string {
  const { batter, bowler, wicket, shot, runs, runsBat, extras } = ball;
  const to = shot ? ` towards ${shot.zone}` : '';
  if (wicket) {
    const out = wicket.batter.name;
    const by = wicket.fielder?.name;
    switch (wicket.kind) {
      case 'bowled':
        return `${out} is bowled by ${bowler.name}.`;
      case 'lbw':
        return `${out} is out LBW to ${bowler.name}.`;
      case 'caught':
        return `${out} is caught by ${by}${to}.`;
      case 'stumped':
        return `${out} is stumped by ${by}.`;
      case 'runout':
        return `${out} is run out by ${by}.`;
    }
  }
  if (runsBat === 6)
    return `${batter.name} hits a six over ${shot?.zone}, ${shot?.distance} metres.`;
  if (runsBat === 4) return `${batter.name} hits a four through ${shot?.zone}.`;
  if (extras) {
    const name = { wide: 'Wide', noball: 'No-ball', bye: 'Bye', legbye: 'Leg bye' }[extras.type];
    const more = extras.type === 'noball' && runsBat > 0 ? `, and ${runsBat} off the bat` : '';
    return `${name} from ${bowler.name}${more}. ${runs} ${runs === 1 ? 'run' : 'runs'}.`;
  }
  if (runs === 0) return `No run. ${bowler.name} at ${ball.speedKph} km/h.`;
  return `${batter.name} takes ${runs}${to}.`;
}
