import { seededRandom } from '@krikbuzz/engine';
import type { Camera, Point } from './camera.ts';

export interface Colours {
  batting: string;
  fielding: string;
}

/** Fielding positions in metres, with the batter at the origin. */
const FIELDERS: readonly Point[] = [
  [-14, 62],
  [20, 60],
  [48, 44],
  [-50, 40],
  [24, 22],
  [-24, 18],
  [44, 4],
  [-40, -8],
  [10, -9],
  [0, 24],
  [0, -7],
];

type Context = CanvasRenderingContext2D;

/** Draws everything that stays still. It is drawn once and reused as a picture behind each frame. */
export function drawStadium(
  c: Context,
  camera: Camera,
  { width, height, colours }: { width: number; height: number; colours: Colours },
): void {
  const at = (...point: Point) => camera.project(point);
  const wide = width > 900;

  const sky = c.createLinearGradient(0, 0, 0, height * 0.55);
  sky.addColorStop(0, '#0a1f2c');
  sky.addColorStop(1, '#17475a');
  c.fillStyle = sky;
  c.fillRect(0, 0, width, height);

  // Rows of seats, each higher and further back than the last.
  for (let row = 9; row >= 0; row--) {
    circle(c, camera, 80 + row * 5.2, 1 + row * 4.4);
    c.lineWidth = at(0, 80 + row * 5.2, 1 + row * 4.4).scale * 7.5;
    c.strokeStyle = row % 2 ? '#0e2a36' : '#113240';
    c.stroke();
  }
  drawCrowd(c, camera, colours);

  // Grass, mown in stripes.
  const middle = at(0, 8);
  const grass = c.createRadialGradient(middle.x, middle.y, 10, middle.x, middle.y, width * 0.56);
  grass.addColorStop(0, '#3aa564');
  grass.addColorStop(0.55, '#26814f');
  grass.addColorStop(1, '#155a3c');
  circle(c, camera, 76);
  c.fillStyle = grass;
  c.fill();
  c.save();
  circle(c, camera, 73);
  c.clip();
  for (let y = -66.5; y < 76; y += 19) {
    fill(
      c,
      camera,
      [
        [-80, y],
        [80, y],
        [80, y + 9.5],
        [-80, y + 9.5],
      ],
      'rgba(255,255,220,.055)',
    );
  }
  c.restore();

  // Boundary boards, glowing in the batting side's colour.
  for (const [size, opacity] of [
    [9, 0.16],
    [4.5, 0.4],
    [1.9, 1],
  ] as const) {
    circle(c, camera, 74.6, 0.9);
    c.lineWidth = at(0, 74).scale * size;
    c.globalAlpha = opacity;
    c.strokeStyle = colours.batting;
    c.stroke();
  }
  c.globalAlpha = 1;
  circle(c, camera, 70);
  c.lineWidth = 1.6;
  c.strokeStyle = '#f7fff2';
  c.stroke();
  circle(c, camera, 27, 0, 10);
  c.setLineDash([5, 6]);
  c.lineWidth = 1.2;
  c.strokeStyle = 'rgba(255,255,255,.5)';
  c.stroke();
  c.setLineDash([]);

  // The pitch, drawn wider than life so it reads on a phone.
  fill(
    c,
    camera,
    [
      [-3, -3],
      [3, -3],
      [3, 23],
      [-3, 23],
    ],
    '#d9c693',
  );
  fill(
    c,
    camera,
    [
      [-1.6, 3],
      [1.6, 3],
      [1.6, 17],
      [-1.6, 17],
    ],
    '#e6d6a8',
  );
  for (const y of [0.8, 19]) {
    const [left, right] = [at(-3, y), at(3, y)];
    c.beginPath();
    c.moveTo(left.x, left.y);
    c.lineTo(right.x, right.y);
    c.lineWidth = 1.4;
    c.strokeStyle = '#fff';
    c.stroke();
  }

  for (const x of [-74, 74]) drawFloodlight(c, at(x, 84, 16), at(x, 84, wide ? 40 : 60));
  for (const [x, y] of FIELDERS) drawPlayer(c, camera, x, y, colours.fielding);
}

/** Seats spread over the stands we can see, for camera flashes when the crowd gets going. */
export function seatsIn(camera: Camera): { x: number; y: number; size: number }[] {
  const random = seededRandom(11);
  return Array.from({ length: 500 }, () => {
    const row = random() * 9.2;
    const angle = (random() - 0.5) * Math.PI * 1.35;
    const radius = 80 + row * 5.2;
    const { x, y, scale } = camera.project([
      Math.sin(angle) * radius,
      Math.cos(angle) * radius,
      3 + row * 4.4,
    ]);
    return { x, y, size: Math.max(1.6, scale * 0.9) };
  });
}

function drawCrowd(c: Context, camera: Camera, { batting, fielding }: Colours): void {
  const random = seededRandom(7); // The same crowd every time, so it does not jump on redraw.
  for (let i = 0; i < 2_600; i++) {
    const row = random() * 9.2;
    const angle = random() * Math.PI * 2;
    const radius = 80 + row * 5.2;
    const [lift, mood, shade] = [random() * 1.6, random(), random()];
    const y = Math.cos(angle) * radius;
    if (y < -62) continue; // Behind the camera.
    const seat = camera.project([Math.sin(angle) * radius, y, 2.4 + row * 4.4 + lift]);
    const phoneLight = mood > 0.965;
    c.fillStyle = phoneLight
      ? '#fff6dc'
      : mood > 0.72
        ? batting
        : mood > 0.5
          ? fielding
          : mood > 0.25
            ? '#6f97a3'
            : '#c9dadb';
    c.globalAlpha = phoneLight ? 1 : 0.34 + shade * 0.36;
    c.fillRect(seat.x, seat.y, Math.max(1.1, seat.scale * 0.62), Math.max(1.3, seat.scale * 0.95));
  }
  c.globalAlpha = 1;
}

function drawFloodlight(
  c: Context,
  base: { x: number; y: number },
  lamp: { x: number; y: number; scale: number },
): void {
  const { x, y, scale } = lamp;
  c.strokeStyle = '#2d5a68';
  c.lineWidth = scale * 2;
  c.beginPath();
  c.moveTo(base.x, base.y);
  c.lineTo(x, y);
  c.stroke();

  const reach = scale * 74;
  const glow = c.createRadialGradient(x, y, 0, x, y, reach);
  glow.addColorStop(0, 'rgba(255,246,214,.62)');
  glow.addColorStop(0.25, 'rgba(255,240,200,.18)');
  glow.addColorStop(1, 'rgba(255,240,200,0)');
  c.fillStyle = glow;
  c.fillRect(x - reach, y - reach, reach * 2, reach * 2);

  const [w, h] = [scale * 17, scale * 10];
  c.fillStyle = '#17333d';
  c.fillRect(x - w / 2, y - h / 2, w, h);
  c.fillStyle = '#fffbea';
  for (let column = 0; column < 5; column++) {
    for (let row = 0; row < 3; row++) {
      c.beginPath();
      const [cx, cy] = [x - w / 2 + (w * (column + 0.5)) / 5, y - h / 2 + (h * (row + 0.5)) / 3];
      c.arc(cx, cy, scale * 1.25, 0, Math.PI * 2);
      c.fill();
    }
  }
}

export function drawPlayer(c: Context, camera: Camera, x: number, y: number, colour: string): void {
  const feet = camera.project([x, y]);
  const size = feet.scale * 3.1;
  c.fillStyle = 'rgba(0,25,15,.42)';
  c.beginPath();
  c.ellipse(feet.x + size * 0.55, feet.y, size * 0.95, size * 0.28, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = colour;
  c.beginPath();
  c.roundRect(feet.x - size * 0.3, feet.y - size * 1.25, size * 0.6, size * 1.25, size * 0.24);
  c.fill();
  c.fillStyle = '#8a5a3c';
  c.beginPath();
  c.arc(feet.x, feet.y - size * 1.47, size * 0.27, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = colour;
  c.beginPath();
  c.arc(feet.x, feet.y - size * 1.55, size * 0.28, Math.PI, 0);
  c.fill();
}

function circle(c: Context, camera: Camera, radius: number, z = 0, centreY = 0): void {
  c.beginPath();
  for (let degrees = 0; degrees <= 360; degrees += 4) {
    const angle = (degrees * Math.PI) / 180;
    const { x, y } = camera.project([
      Math.sin(angle) * radius,
      Math.cos(angle) * radius + centreY,
      z,
    ]);
    if (degrees === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
}

function fill(c: Context, camera: Camera, corners: Point[], colour: string): void {
  c.beginPath();
  corners.forEach((corner, index) => {
    const { x, y } = camera.project(corner);
    if (index === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  });
  c.closePath();
  c.fillStyle = colour;
  c.fill();
}
