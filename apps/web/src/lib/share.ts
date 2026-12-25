import { teamById, teamOf } from '@krikbuzz/engine';
import { toast } from 'sonner';
import { Camera } from '../ground/camera.ts';
import { positionOf } from '../ground/scene.ts';
import { drawStadium } from '../ground/stadium.ts';
import type { Ball } from './match.ts';

/** Drawn at this size and enlarged, so that the ground looks the way it does on a phone. */
const WIDTH = 450;
const HEIGHT = 562.5;
const ENLARGE = 2.4;
const NUM = '"Sofia Sans Extra Condensed Variable", "Arial Narrow", sans-serif';
const SANS = '"Sofia Sans Variable", system-ui, sans-serif';

export interface Card {
  /** The big word, such as "SIX". */
  word: string;
  title: string;
  line: string;
  score: string;
  /** Two short lines beside the score. */
  notes: [string, string];
  colour: string;
  /** The shot to draw on the ground, if there is one. */
  ball?: Ball;
}

/** The card for one ball. */
export function cardFor(ball: Ball, line: string): Card {
  const batting = teamById(teamOf(ball.batter.id));
  const bowling = teamById(teamOf(ball.bowler.id));
  const word = ball.wicket
    ? 'OUT'
    : ball.runsBat === 6
      ? 'SIX'
      : ball.runsBat === 4
        ? 'FOUR'
        : ball.runs === 0
          ? 'DOT'
          : `${ball.runs} ${ball.runs === 1 ? 'RUN' : 'RUNS'}`;
  return {
    word,
    title: ball.wicket ? ball.wicket.batter.name : ball.batter.name,
    line,
    score: `${ball.score.runs}/${ball.score.wickets}`,
    notes: [`${batting.name}, ${ball.score.overs} overs`, `v ${bowling.name}`],
    colour: batting.color,
    ball,
  };
}

/** Shares a card as a picture, or saves it where the browser cannot share. */
export async function shareCard(card: Card): Promise<void> {
  try {
    const picture = await draw(card);
    const file = new File([picture], 'krikbuzz-live.png', { type: 'image/png' });
    const data = { files: [file], text: `${card.title}. ${card.line} ${location.origin}` };
    if (navigator.canShare?.(data)) {
      await navigator.share(data);
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    // Long enough for the download to have begun.
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    toast.success('Picture saved. Send it to someone who missed this.');
  } catch (error) {
    // Closing the share menu is not a problem.
    if (error instanceof DOMException && error.name === 'AbortError') return;
    toast.error('Could not make the picture. Try again.');
  }
}

export async function draw(card: Card): Promise<Blob> {
  await Promise.all([
    document.fonts.load(`800 100px ${NUM}`),
    document.fonts.load(`700 20px ${SANS}`),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * ENLARGE;
  canvas.height = HEIGHT * ENLARGE;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('This browser cannot draw');
  c.scale(ENLARGE, ENLARGE);

  const ground = { width: WIDTH, height: 400 };
  const camera = new Camera(ground.width, ground.height);
  const fielding = card.ball ? teamById(teamOf(card.ball.bowler.id)).color : '#19B5A5';
  drawStadium(c, camera, { ...ground, colours: { batting: card.colour, fielding } });
  if (card.ball?.shot) {
    c.strokeStyle = card.ball.wicket ? '#ff6a70' : '#fff6dc';
    c.lineWidth = 3.6;
    c.lineCap = 'round';
    c.beginPath();
    for (let step = 0; step <= 40; step++) {
      const { x, y } = camera.project(positionOf(card.ball, step / 40));
      if (step === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
    const end = camera.project(positionOf(card.ball, 1));
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(end.x, end.y, 5.5, 0, Math.PI * 2);
    c.fill();
  }

  const fade = c.createLinearGradient(0, 150, 0, 350);
  fade.addColorStop(0, 'rgba(7,23,30,0)');
  fade.addColorStop(1, '#07171e');
  c.fillStyle = fade;
  c.fillRect(0, 150, WIDTH, HEIGHT);

  const text = (value: string, x: number, y: number, font: string, colour: string) => {
    c.font = font;
    c.fillStyle = colour;
    c.fillText(value, x, y);
  };
  c.shadowColor = card.colour;
  c.shadowBlur = 36;
  text(card.word, 26, 318, `800 ${card.word.length > 4 ? 100 : 140}px ${NUM}`, '#fff3cf');
  c.shadowBlur = 0;
  text(card.title, 28, 358, `800 27px ${SANS}`, '#f0f8f5');
  let y = 388;
  for (const row of wrap(c, card.line, WIDTH - 56, `500 18.5px ${SANS}`).slice(0, 3)) {
    text(row, 28, y, `500 18.5px ${SANS}`, '#a7c5c8');
    y += 25;
  }

  text(card.score, 27, 510, `800 62px ${NUM}`, '#f0f8f5');
  const wide = c.measureText(card.score).width;
  text(card.notes[0], 27 + wide + 14, 486, `600 17px ${SANS}`, '#f0f8f5');
  text(card.notes[1], 27 + wide + 14, 508, `500 17px ${SANS}`, '#a7c5c8');
  c.fillStyle = card.colour;
  c.fillRect(0, HEIGHT - 30, WIDTH, 30);
  text('Krikbuzz Live', 28, HEIGHT - 9.5, `800 17px ${SANS}`, '#0b1a1f');
  c.textAlign = 'right';
  text(location.host, WIDTH - 28, HEIGHT - 9.5, `600 15px ${SANS}`, '#0b1a1f');

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture'))), 'image/png');
  });
}

function wrap(c: CanvasRenderingContext2D, line: string, width: number, font: string): string[] {
  c.font = font;
  const rows: string[] = [];
  let row = '';
  for (const word of line.split(' ')) {
    const longer = row ? `${row} ${word}` : word;
    if (row && c.measureText(longer).width > width) {
      rows.push(row);
      row = word;
    } else row = longer;
  }
  return row ? [...rows, row] : rows;
}
