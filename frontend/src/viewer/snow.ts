// Snow on the roof (fun pack "Winter & Christmas"): a white layer a little above each roof face, in strips up the slope
// so it follows a hip end as it narrows towards the ridge.
import { BufferAttribute, BufferGeometry, CanvasTexture } from "three";
import { pointInPolygon, polygonArea } from "../model.ts";
import type { RoofFace } from "../solar.ts";

const WARM = [1, 0.78, 0.42];
const COLOURS = [
  [1, 0.25, 0.3],
  [1, 0.8, 0.25],
  [0.3, 1, 0.45],
  [0.3, 0.55, 1],
];

type Height = (x: number, z: number) => number | null;

/** For each of these faces its height over a point of the ground (null beside it): what lies under another roof. */
function heightsOf(faces: readonly RoofFace[]): Height[] {
  return faces.filter((f) => !f.unbounded && !f.wall && f.ls > 0).map(heightOf);
}

/** A face's height over a point of the ground; null beside it – beside a free-shaped flat roof's rim too (#1390). */
function heightOf(f: RoofFace): Height {
  const eu2 = f.eu[0] * f.eu[0] + f.eu[2] * f.eu[2];
  const es2 = f.es[0] * f.es[0] + f.es[2] * f.es[2];
  return (x: number, z: number): number | null => {
    if (eu2 < 1e-9 || es2 < 1e-9) return null;
    if (f.rim && !pointInPolygon([x, z], f.rim)) return null;
    const dx = x - f.o[0];
    const dz = z - f.o[2];
    const sl = (dx * f.es[0] + dz * f.es[2]) / es2;
    if (sl < 0 || sl > f.ls) return null;
    const u = (dx * f.eu[0] + dz * f.eu[2]) / eu2;
    const [u0, u1] = f.span(sl);
    return u < u0 || u > u1 ? null : f.o[1] + f.es[1] * sl + f.eu[1] * u;
  };
}

/**
 * The fairy lights of these faces: a bulb every 25 cm along every eave and, with `outline`, up the gable edges (a hip
 * roof's hips) and along the ridge – the whole roof drawn in light. Just in front of the edges, under the eaves and
 * verges and on top of the ridge; where two faces share an edge it gets one chain. Warm white or the colours in turn
 * (positions and colours for points). Part of the roof, so they ride with it when the floors are pulled apart.
 * `others` are the roof's other faces (its whole roof may be given; a face's own section is left out): no bulb hangs
 * where one of them is above the spot – a dormer's edges that run on inside the main roof, the eave of a wing under
 * the roof it meets (#1315). A free-shaped flat roof is lit along its own rim, not round the box about it (#1390).
 */
export function roofLightPoints(faces: readonly RoofFace[], dy: number, colourful: boolean, outline = true, others: readonly RoofFace[] = []): { positions: Float32Array; colors: Float32Array } | null {
  const p: number[] = [];
  const c: number[] = [];
  const seen = new Set<string>();
  let k = 0;
  const over = others.filter((f) => !f.unbounded && !f.wall && f.ls > 0).map((f) => ({ section: f.section, h: heightOf(f) }));
  // the section of the face whose edges are lit now: its own faces never hide them
  let own: string | null = null;
  const bulb = (x: number, y: number, z: number) => {
    if (over.some((o) => o.section !== own && (o.h(x, z) ?? -Infinity) > y + 0.1)) return;
    // one bulb where two faces' edges meet (a ridge, a hip): the second chain would sit on the first
    const key = `${Math.round(x / 0.08)},${Math.round(y / 0.08)},${Math.round(z / 0.08)}`;
    if (seen.has(key)) return;
    seen.add(key);
    p.push(x, y - dy, z);
    c.push(...(colourful ? COLOURS[k++ % COLOURS.length] : WARM));
  };
  const along = (a: number[], b: number[], away: number[], lift = -0.04) => {
    const l = Math.hypot(away[0], away[2]);
    const ox = l ? (away[0] / l) * 0.05 : 0;
    const oz = l ? (away[2] / l) * 0.05 : 0;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const n = Math.max(2, Math.round(len / 0.25) + 1);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      bulb(a[0] + (b[0] - a[0]) * t + ox, a[1] + (b[1] - a[1]) * t + lift, a[2] + (b[2] - a[2]) * t + oz);
    }
  };
  const at = (f: RoofFace, u: number, s: number) => [f.o[0] + f.eu[0] * u + f.es[0] * s, f.o[1] + f.eu[1] * u + f.es[1] * s, f.o[2] + f.eu[2] * u + f.es[2] * s];
  for (const f of faces) {
    if (f.unbounded || f.wall) continue;
    own = f.section;
    const [u0, u1] = f.span(0);
    if (!f.flat) {
      along(at(f, u0, 0), at(f, u1, 0), [-f.es[0], 0, -f.es[2]]);
      if (outline && f.ls > 0) {
        const [t0, t1] = f.span(f.ls);
        // the gable edges (or hips) up to the ridge, and the ridge on top
        along(at(f, u0, 0), at(f, t0, f.ls), [-f.eu[0], 0, -f.eu[2]]);
        along(at(f, u1, 0), at(f, t1, f.ls), [f.eu[0], 0, f.eu[2]]);
        if (t1 - t0 > 0.05) along(at(f, t0, f.ls), at(f, t1, f.ls), [0, 0, 0], 0.04);
      }
      continue;
    }
    if (f.rim && f.rim.length >= 3) {
      // a free shape: along its own outline, each side outwards (the outline may turn either way round)
      const sign = polygonArea(f.rim) >= 0 ? 1 : -1;
      const n = f.rim.length;
      for (let i = 0; i < n; i++) {
        const [ax, az] = f.rim[i];
        const [bx, bz] = f.rim[(i + 1) % n];
        along([ax, f.o[1], az], [bx, f.o[1], bz], [(bz - az) * sign, 0, -(bx - ax) * sign]);
      }
      continue;
    }
    // a flat roof: its whole rim, each side outwards from the middle
    const q = [at(f, u0, 0), at(f, u1, 0), at(f, u1, f.ls), at(f, u0, f.ls)];
    const mid = at(f, (u0 + u1) / 2, f.ls / 2);
    for (let i = 0; i < 4; i++) {
      const a = q[i];
      const b = q[(i + 1) % 4];
      along(a, b, [(a[0] + b[0]) / 2 - mid[0], 0, (a[2] + b[2]) / 2 - mid[2]]);
    }
  }
  return p.length ? { positions: new Float32Array(p), colors: new Float32Array(c) } : null;
}

/**
 * The snow layer of these faces; heights are taken `dy` lower (the roof part's own origin). Null without faces.
 * `others` are the faces of the other roof sections: no snow lies where one of them is above the spot – the slope
 * under a dormer, and the rear of a dormer's own roof that runs on inside the main roof. Drawn there it showed in
 * the room below as slanting white planes (#1324).
 */
export function roofSnowGeometry(faces: readonly RoofFace[], dy: number, others: readonly RoofFace[] = []): BufferGeometry | null {
  const p: number[] = [];
  const LIFT = 0.035;
  const STRIPS = 6;
  const over = heightsOf(others);
  const covered = (q: number[]) => over.some((h) => (h(q[0], q[2]) ?? -Infinity) > q[1] + dy + 0.02);
  for (const f of faces) {
    if (f.unbounded || f.wall || f.ls <= 0) continue;
    const at = (u: number, s: number) => [
      f.o[0] + f.eu[0] * u + f.es[0] * s + f.n[0] * LIFT,
      f.o[1] + f.eu[1] * u + f.es[1] * s + f.n[1] * LIFT - dy,
      f.o[2] + f.eu[2] * u + f.es[2] * s + f.n[2] * LIFT,
    ];
    // with other sections about, in small cells that can be left out one by one
    const strips = over.length ? Math.max(STRIPS, Math.ceil(f.ls / 0.3)) : STRIPS;
    for (let k = 0; k < strips; k++) {
      const s0 = (f.ls * k) / strips;
      const s1 = (f.ls * (k + 1)) / strips;
      const [a0, b0] = f.span(s0);
      const [a1, b1] = f.span(s1);
      if (b0 <= a0 && b1 <= a1) continue;
      const cells = over.length ? Math.max(1, Math.ceil(Math.max(b0 - a0, b1 - a1) / 0.3)) : 1;
      for (let c = 0; c < cells; c++) {
        const t0 = c / cells;
        const t1 = (c + 1) / cells;
        const q = [at(a0 + (b0 - a0) * t0, s0), at(a0 + (b0 - a0) * t1, s0), at(a1 + (b1 - a1) * t1, s1), at(a1 + (b1 - a1) * t0, s1)];
        if (over.length && covered([(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2, (q[0][2] + q[2][2]) / 2])) continue;
        for (const i of [0, 1, 2, 0, 2, 3]) p.push(...q[i]);
      }
    }
  }
  if (!p.length) return null;
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(p), 3));
  return g;
}

let dot: CanvasTexture | null = null;

/** A round, soft spot for points (bulbs, sparks) instead of squares: drawn once, shared. */
export function dotTexture(): CanvasTexture | null {
  if (dot) return dot;
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (!g) return null;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.35, "rgba(255,255,255,0.9)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  dot = new CanvasTexture(c);
  return dot;
}
