import { RUN_UP_MS, shotTiming } from '../ground/timing.ts';
import { useCheers } from './cheers.ts';
import { useListen } from './listen.ts';
import { useLive } from './live.ts';
import type { Ball } from './match.ts';
import { useReel } from './reel.ts';

/** How loud the crowd is while nothing happens. */
const MURMUR = 0.055;
const LOUDNESS = 1.5;

/**
 * The sound of the ground, made from noise by the browser's own audio engine. There are no
 * recordings to download or to need a licence for. A crowd is close to filtered noise: thousands of
 * voices with no single one standing out.
 */
class Stadium {
  private readonly context = new AudioContext();
  private readonly out: GainNode;
  private readonly noise: AudioBuffer;
  private readonly murmur: GainNode;

  constructor() {
    const { context } = this;
    this.out = context.createGain();
    this.out.gain.value = LOUDNESS;
    // Keeps a roar on top of the murmur from distorting.
    const limiter = context.createDynamicsCompressor();
    this.out.connect(limiter).connect(context.destination);
    this.noise = softNoise(context);

    this.murmur = context.createGain();
    this.murmur.gain.value = 0;
    const low = this.filter('bandpass', 480, 0.5);
    this.loop().connect(low).connect(this.murmur).connect(this.out);
    // Two slow waves that do not line up, so that the crowd swells without a pattern.
    for (const [speed, depth] of [
      [0.11, 0.016],
      [0.29, 0.01],
    ] as const) {
      const wave = context.createOscillator();
      const amount = context.createGain();
      wave.frequency.value = speed;
      amount.gain.value = depth;
      wave.connect(amount).connect(this.murmur.gain);
      wave.start();
    }
    this.murmur.gain.setTargetAtTime(MURMUR, context.currentTime, 0.8);
  }

  wake = () => void this.context.resume();
  sleep = () => void this.context.suspend();
  close = () => void this.context.close();

  /** Quieter while the radio speaks. */
  duck(under: boolean): void {
    this.out.gain.setTargetAtTime(LOUDNESS * (under ? 0.35 : 1), this.context.currentTime, 0.15);
  }

  /** Bat on ball: a click with a little wood in it. */
  crack(power: number, delay: number): void {
    const at = this.context.currentTime + delay;
    const wood = this.context.createOscillator();
    wood.frequency.setValueAtTime(1_250, at);
    wood.frequency.exponentialRampToValueAtTime(420, at + 0.05);
    wood.connect(this.envelope(at, 0.002, 0.25 * power, 0.07)).connect(this.out);
    wood.start(at);
    wood.stop(at + 0.12);
    this.burst(at, 2_300, 1.1, 0.002, 0.5 * power, 0.03);
  }

  /** The crowd goes up. `size` is from 0 to 1. */
  roar(size: number, delay = 0): void {
    const at = this.context.currentTime + delay;
    const length = 0.9 + size * 2.2;
    const voice = this.burst(at, 620, 0.7, 0.16, 0.5 * size, length);
    voice.frequency.exponentialRampToValueAtTime(1_150, at + 0.35);
    voice.frequency.exponentialRampToValueAtTime(700, at + length);
    this.applause(at + 0.2, size, length);
  }

  /** A wicket: a gasp that falls, then a roar from the other half of the ground. */
  gasp(delay = 0): void {
    const at = this.context.currentTime + delay;
    const voice = this.burst(at, 900, 1.6, 0.05, 0.42, 0.9);
    voice.frequency.exponentialRampToValueAtTime(330, at + 0.8);
    this.roar(0.7, delay + 0.45);
  }

  /** Hands, not voices: many tiny clicks at random moments. */
  applause(at: number, size: number, length: number): void {
    const claps = Math.round(20 + 70 * size);
    for (let i = 0; i < claps; i++) {
      // More of them early on, thinning out.
      const when = at + Math.random() ** 1.6 * length;
      this.burst(
        when,
        1_500 + Math.random() * 1_600,
        1.4,
        0.001,
        0.05 + 0.07 * Math.random(),
        0.03,
      );
    }
  }

  clap(count: number): void {
    this.applause(this.context.currentTime, Math.min(1, count / 40), 0.5);
  }

  private burst(
    at: number,
    frequency: number,
    q: number,
    attack: number,
    peak: number,
    decay: number,
  ): BiquadFilterNode {
    const band = this.filter('bandpass', frequency, q);
    band.frequency.setValueAtTime(frequency, at);
    const source = this.loop(at, attack + decay + 0.3);
    source
      .connect(band)
      .connect(this.envelope(at, attack, peak, decay))
      .connect(this.out);
    return band;
  }

  private envelope(at: number, attack: number, peak: number, decay: number): GainNode {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    return gain;
  }

  private loop(at = 0, length?: number): AudioBufferSourceNode {
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    source.start(at, Math.random() * this.noise.duration);
    if (length) source.stop(at + length);
    return source;
  }

  private filter(type: BiquadFilterType, frequency: number, q: number): BiquadFilterNode {
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    return filter;
  }
}

/** Noise with less hiss than plain random numbers, closer to a distant crowd. */
function softNoise(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(2, context.sampleRate * 4, context.sampleRate);
  for (const channel of [0, 1]) {
    const samples = buffer.getChannelData(channel);
    let last = 0;
    for (let i = 0; i < samples.length; i++) {
      last = last * 0.82 + (Math.random() * 2 - 1) * 0.42;
      samples[i] = last;
    }
  }
  return buffer;
}

let stadium: Stadium | null = null;

/** The sounds of one ball, timed to match what is drawn. */
export function soundOf(ball: Ball): void {
  if (!stadium || document.hidden) return;
  const lands = shotTiming(ball).lands / 1_000;
  if (ball.shot) stadium.crack(ball.runsBat >= 4 ? 1 : 0.55, RUN_UP_MS / 1_000);
  if (ball.wicket) stadium.gasp(lands);
  else if (ball.runsBat === 6) stadium.roar(1, lands);
  else if (ball.runsBat === 4) stadium.roar(0.6, lands);
  else if (ball.runsBat >= 2) stadium.roar(0.2, lands);
}

/** Lets the radio be heard over the crowd. */
export const duckCrowd = (under: boolean) => stadium?.duck(under);

useListen.subscribe((now, before) => {
  if (now.crowd === before.crowd) return;
  if (now.crowd) {
    stadium = new Stadium();
    stadium.wake();
  } else {
    stadium?.close();
    stadium = null;
  }
});
useLive.subscribe((now, before) => {
  // While a replay is open, it makes its own sounds.
  if (now.inPlay && now.inPlay !== before.inPlay && !useReel.getState().balls) soundOf(now.inPlay);
});
useCheers.subscribe((now, before) => {
  if (now.burst && now.burst !== before.burst) stadium?.clap(now.burst.count);
});
document.addEventListener('visibilitychange', () =>
  document.hidden ? stadium?.sleep() : stadium?.wake(),
);
