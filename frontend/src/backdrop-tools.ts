// Putting a floor plan picture right before tracing it: a scan stretched in one direction, a photo taken at an angle.
// Pure functions; the editor draws the result into a new picture.

import type { Vec2 } from "./model.ts";

/** A stretch of known length in the picture: how far it runs along the picture's width and height, and its real length. */
export interface Measured {
  /** Along the picture's own sides (any unit, the same for both measurements and both directions). */
  d: Vec2;
  real: number;
}

/**
 * The scale of a picture along its width (`a`) and along its height (`b`) that gives two measured stretches their
 * real lengths. With one stretch the scale is the same both ways; a second one, running across the first, tells
 * whether the picture is stretched (a scan, a screenshot of a squeezed PDF). `off` is by how much the two directions
 * differ (0.03 = 3 %). Null when the two stretches run too much the same way to tell, or contradict each other.
 */
export function stretchFrom(m1: Measured, m2: Measured): { a: number; b: number; off: number } | null {
  const [u1, v1] = [m1.d[0] ** 2, m1.d[1] ** 2];
  const [u2, v2] = [m2.d[0] ** 2, m2.d[1] ** 2];
  const det = u1 * v2 - u2 * v1;
  // (the sine of the angle between the two stretches, squared, as seen in squares)
  if (Math.abs(det) < 0.15 * (u1 + v1) * (u2 + v2)) return null;
  const a2 = (m1.real ** 2 * v2 - m2.real ** 2 * v1) / det;
  const b2 = (u1 * m2.real ** 2 - u2 * m1.real ** 2) / det;
  if (!(a2 > 0) || !(b2 > 0)) return null;
  const a = Math.sqrt(a2);
  const b = Math.sqrt(b2);
  return { a, b, off: Math.abs(b / a - 1) };
}

/** Four points in the order top left, top right, bottom right, bottom left (y grows downwards), however they were tapped. */
export function orderQuad(points: readonly Vec2[]): Vec2[] {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  const round = [...points].sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
  // clockwise on the screen from the angle −π; the top left one is the one nearest to the top left
  let first = 0;
  for (let i = 1; i < round.length; i++) if (round[i][0] + round[i][1] < round[first][0] + round[first][1]) first = i;
  return round.map((_, i) => round[(i + first) % round.length]);
}

/** The size of the sheet inside the four corners: the mean of its opposite sides. */
export function quadSize(q: readonly Vec2[]): [number, number] {
  const len = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(len(q[0], q[1]) + len(q[3], q[2])) / 2, (len(q[0], q[3]) + len(q[1], q[2])) / 2];
}

/**
 * The projective map that takes the unit square's corners (0,0) (1,0) (1,1) (0,1) to the four corners `q`
 * (top left, top right, bottom right, bottom left): returns a function from (s, t) in the square to a point.
 */
export function squareToQuad(q: readonly Vec2[]): (s: number, t: number) => Vec2 {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = Math.abs(den) < 1e-12 ? 0 : (sx * dy2 - dx2 * sy) / den;
  const h = Math.abs(den) < 1e-12 ? 0 : (dx1 * sy - sx * dy1) / den;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  return (s, t) => {
    const w = g * s + h * t + 1;
    return [(a * s + b * t + x0) / w, (d * s + e * t + y0) / w];
  };
}

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array | number[];
  width: number;
  height: number;
}

/**
 * The part of a picture inside four corners (pixels; top left, top right, bottom right, bottom left), pulled straight
 * into a rectangle of `w` × `h` pixels: a sheet photographed at an angle becomes a flat plan again. RGBA, sampled
 * between the four nearest pixels; outside the picture it is white.
 */
export function warpQuad(src: Pixels, quad: readonly Vec2[], w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const at = squareToQuad(quad);
  const { data, width, height } = src;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [px, py] = at((x + 0.5) / w, (y + 0.5) / h);
      const o = (y * w + x) * 4;
      const fx = px - 0.5;
      const fy = py - 0.5;
      if (!(fx > -1 && fy > -1 && fx < width && fy < height)) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
        continue;
      }
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(fy)));
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0));
      const ty = Math.max(0, Math.min(1, fy - y0));
      for (let ch = 0; ch < 4; ch++) {
        const top = data[(y0 * width + x0) * 4 + ch] * (1 - tx) + data[(y0 * width + x1) * 4 + ch] * tx;
        const bottom = data[(y1 * width + x0) * 4 + ch] * (1 - tx) + data[(y1 * width + x1) * 4 + ch] * tx;
        out[o + ch] = top * (1 - ty) + bottom * ty;
      }
    }
  }
  return out;
}
