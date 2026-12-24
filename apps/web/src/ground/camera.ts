/** A point on the ground in metres. x is to the right, y is away from the batter, z is up. */
export type Point = readonly [x: number, y: number, z?: number];

/** Where something lands on the canvas, and how many pixels one metre is there. */
export interface OnScreen {
  x: number;
  y: number;
  scale: number;
}

/** Where the camera is, and the point it looks at. */
const EYE = { y: -112, z: 78 };
const TARGET = { y: 2, z: 0 };

/**
 * Turns the flat ground into a view from the stand behind the batter.
 *
 * The camera looks along the pitch and slightly down. Things further away are divided by a larger
 * distance, so they come out smaller, which is all that perspective is.
 */
export class Camera {
  private readonly forward: { y: number; z: number };
  private readonly centre: { x: number; y: number };
  private readonly zoom: number;

  constructor(width: number, height: number) {
    const length = Math.hypot(TARGET.y - EYE.y, TARGET.z - EYE.z);
    this.forward = { y: (TARGET.y - EYE.y) / length, z: (TARGET.z - EYE.z) / length };
    this.centre = { x: width / 2, y: height * (width > 900 ? 0.6 : 0.53) };
    this.zoom = Math.min(width * 0.86, height * 1.22);
  }

  project([x, y, z = 0]: Point): OnScreen {
    const dy = y - EYE.y;
    const dz = z - EYE.z;
    const depth = dy * this.forward.y + dz * this.forward.z;
    const height = dz * this.forward.y - dy * this.forward.z;
    return {
      x: this.centre.x + (this.zoom * x) / depth,
      y: this.centre.y - (this.zoom * height) / depth,
      scale: this.zoom / depth,
    };
  }
}
