import { teamById, teamOf } from '@krikbuzz/engine';
import type { Ball } from '../lib/match.ts';
import { Camera, type Point } from './camera.ts';
import { type Colours, drawPlayer, drawStadium, seatsIn } from './stadium.ts';
import { RUN_UP_MS, shotTiming } from './timing.ts';

const LAMP = '#fff6dc';
const RED = '#ff6a70';
const CARD_FONT = '"Sofia Sans Extra Condensed Variable", "Arial Narrow", sans-serif';
/** Older shots than this are dropped, or the ground becomes a tangle. */
const KEEP_SHOTS = 30;

const isBig = (ball: Ball) => ball.wicket !== null || ball.runsBat >= 4;

/**
 * The live ground. The stadium is drawn once onto a hidden canvas. Each frame copies it, then draws
 * only the shots, so a phone can keep up. Frames run only while a ball is moving.
 */
export class GroundScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly c: CanvasRenderingContext2D;
  private readonly backdrop = document.createElement('canvas');
  private camera = new Camera(1, 1);
  private width = 0;
  private height = 0;
  private density = 1;
  private colours: Colours = { batting: '#FF7A1A', fielding: '#19B5A5' };
  private shots: Ball[] = [];
  private playing: { ball: Ball; since: number } | null = null;
  private frame = 0;
  private quiet = false;
  private seats: ReturnType<typeof seatsIn> = [];
  /** How lively the crowd is, from 0 to 1, when that was set. It calms down by itself. */
  private cheering = { level: 0, since: 0 };

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot draw the ground');
    this.canvas = canvas;
    this.c = context;
    // The number cards need their font. Draw again once it has loaded.
    void document.fonts?.ready.then(() => this.requestFrame());
  }

  /** Shows an innings as it stands, with no animation. */
  setInnings(balls: Ball[]): void {
    const [first] = balls;
    if (first) this.setSides(first);
    this.shots = balls.filter((ball) => ball.shot).slice(-KEEP_SHOTS);
    this.playing = null;
    this.requestFrame();
  }

  /** Leaves out the number cards, for when the ground is small and sits behind the score. */
  setQuiet(quiet: boolean): void {
    this.quiet = quiet;
    this.requestFrame();
  }

  /** Sets off camera flashes in the stands. `level` is from 0 to 1. */
  cheer(level: number): void {
    const now = performance.now();
    this.cheering = { level: Math.min(1, this.levelAt(now) + level), since: now };
    this.requestFrame();
  }

  private levelAt(now: number): number {
    const { level, since } = this.cheering;
    return Math.max(0, level - (now - since) / 1_800);
  }

  play(ball: Ball): void {
    if (this.playing) this.remember(this.playing.ball);
    this.setSides(ball);
    this.playing = { ball, since: performance.now() };
    this.requestFrame();
  }

  resize(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width === 0 || (width === this.width && height === this.height)) return;
    this.width = width;
    this.height = height;
    this.density = Math.min(2, window.devicePixelRatio || 1);
    for (const canvas of [this.canvas, this.backdrop]) {
      canvas.width = Math.round(width * this.density);
      canvas.height = Math.round(height * this.density);
    }
    this.camera = new Camera(width, height);
    this.seats = seatsIn(this.camera);
    this.paintBackdrop();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
  }

  private setSides(ball: Ball): void {
    const batting = teamById(teamOf(ball.batter.id)).color;
    const fielding = teamById(teamOf(ball.bowler.id)).color;
    if (batting === this.colours.batting) return;
    this.colours = { batting, fielding };
    this.shots = [];
    this.paintBackdrop();
  }

  private paintBackdrop(): void {
    const context = this.backdrop.getContext('2d');
    if (!context || this.width === 0) return;
    context.setTransform(this.density, 0, 0, this.density, 0, 0);
    const { width, height, colours } = this;
    drawStadium(context, this.camera, { width, height, colours });
    this.requestFrame();
  }

  private remember(ball: Ball): void {
    if (ball.shot) this.shots = [...this.shots, ball].slice(-KEEP_SHOTS);
  }

  private requestFrame(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame((now) => this.draw(now));
  }

  private draw(now: number): void {
    this.frame = 0;
    const { c, density, shots } = this;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.backdrop, 0, 0);
    c.setTransform(density, 0, 0, density, 0, 0);
    const excited = this.levelAt(now);
    if (excited > 0) this.drawFlashes(excited);

    shots.forEach((ball, index) => {
      const age = (index + 4) / (shots.length + 4);
      this.drawPath(ball, 1, (isBig(ball) ? 0.5 : 0.18) * age, isBig(ball) ? 2 : 1.2);
    });
    for (const ball of shots) if (isBig(ball)) this.drawCard(ball, 1);

    this.drawStumps(20, false);
    const { moving, bowled } = this.drawPlaying(now);
    this.drawStumps(0, bowled);
    drawPlayer(c, this.camera, -2.6, -1.4, this.colours.batting);
    drawPlayer(c, this.camera, 3.4, 20.6, this.colours.batting);
    if (moving || excited > 0) this.requestFrame();
  }

  /** Different seats every frame, which is what makes them twinkle. */
  private drawFlashes(level: number): void {
    const { c, seats } = this;
    c.fillStyle = '#fff8dc';
    for (let i = 0; i < level * 26; i++) {
      const seat = seats[Math.floor(Math.random() * seats.length)];
      if (!seat) continue;
      const size = seat.size * (0.8 + Math.random() * 1.6);
      c.globalAlpha = 0.25;
      c.beginPath();
      c.arc(seat.x, seat.y, size * 2.4, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 0.95;
      c.beginPath();
      c.arc(seat.x, seat.y, size * 0.7, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
  }

  /** Draws the ball in play: down the pitch, off the bat, then a ring where it ends up. */
  private drawPlaying(now: number): { moving: boolean; bowled: boolean } {
    if (!this.playing) return { moving: false, bowled: false };
    const { ball, since } = this.playing;
    const time = now - since;
    const { travels } = shotTiming(ball);
    const afterShot = time - RUN_UP_MS - travels;
    const bowled =
      time > RUN_UP_MS && ['bowled', 'lbw', 'stumped'].includes(ball.wicket?.kind ?? '');

    if (time < RUN_UP_MS) {
      const done = time / RUN_UP_MS;
      const bounce = 0.62;
      const height =
        done < bounce
          ? 5.2 * (1 - done / bounce)
          : 3.2 * Math.sin(((done - bounce) / (1 - bounce)) * 1.5);
      const drift = ball.extras?.type === 'wide' ? done * 3 : 0;
      this.drawBall([0.6 * (1 - done) + drift, 20 - 19 * done, height]);
      return { moving: true, bowled };
    }
    if (ball.shot && afterShot < 0) {
      // Fast off the bat, then slowing.
      const done = 1 - (1 - (time - RUN_UP_MS) / travels) ** 1.7;
      this.drawPath(ball, done, 0.95, 3.4);
      this.drawBall(positionOf(ball, done));
      return { moving: true, bowled };
    }
    if (ball.shot) {
      this.drawPath(ball, 1, 0.95, 3);
      this.drawRing(ball, Math.min(1, afterShot / 700));
      if (isBig(ball)) this.drawCard(ball, 1 + 0.8 * Math.max(0, 1 - afterShot / 260));
    }
    if (afterShot < 750) return { moving: true, bowled };
    this.remember(ball);
    this.playing = null;
    return { moving: false, bowled };
  }

  private drawPath(ball: Ball, upTo: number, opacity: number, width: number): void {
    if (!ball.shot) return;
    const { c } = this;
    c.strokeStyle = ball.wicket ? RED : ball.runsBat >= 4 ? LAMP : '#d8f0dd';
    c.globalAlpha = opacity;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.beginPath();
    for (let step = 0; step <= 26; step++) {
      const { x, y } = this.camera.project(positionOf(ball, (upTo * step) / 26));
      if (step === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
    c.globalAlpha = 1;
  }

  private drawBall([x, y, z = 0]: Point): void {
    const { c } = this;
    const shadow = this.camera.project([x, y]);
    const ball = this.camera.project([x, y, z]);
    const k = shadow.scale;
    c.fillStyle = 'rgba(0,20,10,.5)';
    c.beginPath();
    c.ellipse(shadow.x, shadow.y, k * 1.2, k * 0.5, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(255,250,225,.25)';
    c.beginPath();
    c.arc(ball.x, ball.y, k * 2.6 + 3, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(ball.x, ball.y, k * 0.95 + 1.5, 0, Math.PI * 2);
    c.fill();
  }

  private drawRing(ball: Ball, done: number): void {
    const { c } = this;
    const { x, y } = this.camera.project(positionOf(ball, 1));
    c.strokeStyle = ball.wicket ? RED : LAMP;
    c.lineWidth = 2.4 * (1 - done) + 0.4;
    c.globalAlpha = 1 - done;
    c.beginPath();
    c.ellipse(x, y, 8 + done * 34, 3 + done * 13, 0, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 1;
  }

  /** A held-up card saying what the shot was worth, like the ones fans bring to the ground. */
  private drawCard(ball: Ball, size: number): void {
    if (!ball.shot || this.quiet) return;
    const { c } = this;
    const text = ball.wicket ? 'W' : String(ball.runsBat);
    const spot = this.camera.project(positionOf(ball, 1));
    const w = Math.max(17, spot.scale * 4.2) * size;
    const h = w * 1.18;
    const x = Math.max(w / 2 + 3, Math.min(this.width - w / 2 - 3, spot.x));
    c.save();
    c.translate(x, Math.max(h + 2, spot.y) - h / 2);
    c.rotate(((ball.shot.angle % 9) - 4) * 0.03);
    c.fillStyle = text === 'W' ? RED : text === '6' ? '#fff3cf' : '#ffffff';
    c.beginPath();
    c.roundRect(-w / 2, -h / 2, w, h, w * 0.17);
    c.fill();
    c.fillStyle = '#0b1a1f';
    c.font = `800 ${h * 0.88}px ${CARD_FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 0, h * 0.05);
    c.restore();
  }

  private drawStumps(y: number, broken: boolean): void {
    const { c } = this;
    for (const x of [-0.85, 0, 0.85]) {
      const foot = this.camera.project([x, y]);
      const top = broken
        ? this.camera.project([x * 2.5 + 0.5, y + 1.4, 2.2])
        : this.camera.project([x, y, 3.2]);
      c.strokeStyle = broken ? RED : '#fff3cf';
      c.lineWidth = Math.max(1.6, foot.scale * 0.36);
      c.beginPath();
      c.moveTo(foot.x, foot.y);
      c.lineTo(top.x, top.y);
      c.stroke();
    }
  }
}

/** Where a shot has got to. Sixes and catches go up and come down; fours skip along the ground. */
export function positionOf(ball: Ball, done: number): Point {
  if (!ball.shot) return [0, 0, 0];
  const angle = (ball.shot.angle * Math.PI) / 180;
  const distance = ball.shot.distance * done;
  const arc = done * (1 - done);
  const height =
    ball.runsBat === 6
      ? 106 * arc
      : ball.wicket?.kind === 'caught'
        ? 52 * arc
        : Math.abs(Math.sin(done * Math.PI * (ball.runsBat === 4 ? 3 : 2))) *
          (ball.runsBat === 4 ? 5 : 2) *
          (1 - done);
  return [Math.sin(angle) * distance, Math.cos(angle) * distance, height + 0.7 * (1 - done)];
}
