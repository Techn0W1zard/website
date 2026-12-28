// Builds the wizard as parametric surfaces. Units: the face is centred on the
// origin, +y is up, +z faces the viewer. Every vertex also carries the
// coordinate its engraved lines follow, so lines wrap around each form.

type V3 = [number, number, number];

export const PART = { crown: 0, brim: 1, band: 2, face: 3, eyes: 4, collar: 5, robe: 6, cape: 7, gem: 8 } as const;

export const FLOATS_PER_VERTEX = 10; // position 3, normal 3, line, part, trim, shade

interface Sample {
  p: V3;
  line: number;
  trim?: number;
  shade?: number;
}

const TAU = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Catmull-Rom through evenly spaced keys. */
function curve(keys: number[], t: number): number {
  const n = keys.length - 1;
  const x = clamp(t) * n;
  const i = Math.min(Math.floor(x), n - 1);
  const f = x - i;
  const a = keys[Math.max(i - 1, 0)], b = keys[i], c = keys[i + 1], d = keys[Math.min(i + 2, n)];
  return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3);
}

const SPINE_X = [0, -0.03, -0.01, 0.13, 0.4, 0.72, 0.93];
const SPINE_Y = [0.4, 0.8, 1.2, 1.55, 1.79, 1.8, 1.62];
const SPINE_Z = [0, 0, -0.03, -0.05, -0.02, 0.08, 0.16];
const CROWN_R = [0.69, 0.57, 0.46, 0.35, 0.235, 0.125, 0.012];

function crown(u: number, t: number): Sample {
  const a = u * TAU;
  const at = (s: number): V3 => [curve(SPINE_X, s), curve(SPINE_Y, s), curve(SPINE_Z, s)];
  const c = at(t);
  const tangent = normalize(sub(at(Math.min(t + 0.01, 1)), at(Math.max(t - 0.01, 0))));
  const side = normalize(cross(tangent, [0, 0, 1]));
  const front = cross(side, tangent);
  // Creases where the felt has slumped under its own weight.
  const slump = smooth(0.12, 0.45, t) * (1 - smooth(0.85, 1, t));
  const crease = 1 + slump * (0.075 * Math.sin(t * 25 + 1.6 * Math.sin(a + 0.6)) + 0.03 * Math.sin(t * 47 + a * 2));
  const r = curve(CROWN_R, t) * crease;
  const x = Math.sin(a) * r, z = Math.cos(a) * r;
  return {
    p: [c[0] + side[0] * x + front[0] * z, c[1] + side[1] * x + front[1] * z, c[2] + side[2] * x + front[2] * z],
    line: t * 2.35 - 0.3 * z,
    shade: mix(0.72, 1, smooth(0.08, 0.3, t)),
  };
}

function brim(u: number, t: number): Sample {
  const a = u * TAU;
  const under = t > 0.5;
  const k = under ? (1 - t) * 2 : t * 2;
  const outer = 1.5 * (1 + 0.035 * Math.sin(3 * a + 1) + 0.02 * Math.sin(5 * a));
  const r = mix(0.56, outer, k);
  const droop = -0.2 * k ** 1.7 + k * k * (0.085 * Math.sin(2 * a + 0.5) + 0.04 * Math.sin(3 * a + 2.2) - 0.08 * Math.sin(a) ** 2 - 0.2 * Math.max(Math.cos(a), 0) ** 1.5);
  const thickness = 0.045 * (1 - k ** 6);
  return {
    p: [Math.sin(a) * r, 0.47 + droop - (under ? thickness : 0), Math.cos(a) * r],
    line: r * 1.02,
    trim: smooth(0.945, 0.965, k),
    shade: under ? 0.35 : mix(0.55, 1, smooth(0, 0.3, k)),
  };
}

function band(u: number, t: number): Sample {
  const a = u * TAU;
  const y = mix(0.42, 0.62, t);
  const r = mix(0.725, 0.655, t) + 0.02 * Math.sin(t * Math.PI);
  return { p: [Math.sin(a) * r, y, Math.cos(a) * r], line: y, trim: 1, shade: 1 };
}

function ellipsoid(c: V3, r: V3) {
  return (u: number, t: number): Sample => {
    const a = u * TAU, b = t * Math.PI;
    const p: V3 = [c[0] + r[0] * Math.sin(b) * Math.sin(a), c[1] - r[1] * Math.cos(b), c[2] + r[2] * Math.sin(b) * Math.cos(a)];
    return { p, line: p[1] };
  };
}

const COLLAR_GAP = 0.2;
function collar(u: number, t: number): Sample {
  const a = mix(COLLAR_GAP, TAU - COLLAR_GAP, u);
  const fromFront = Math.min(a, TAU - a);
  const rise = mix(0.2, 0.92, smooth(COLLAR_GAP, 1.25, fromFront) ** 0.8);
  // Lapels fold open towards the viewer.
  const lapel = 1 - smooth(0.25, 1.1, fromFront);
  const r = mix(0.62, mix(1.02, 1.1, smooth(0.4, 1.5, fromFront)), t ** 1.15);
  const y = -0.8 + rise * t - 0.05 * lapel * t;
  const z = Math.cos(a) * r * 0.9 + 0.1 * lapel * t;
  return {
    p: [Math.sin(a) * r * 1.02, y, z],
    line: y * 1.05 - 0.34 * z,
    trim: Math.max(smooth(0.93, 0.95, t), smooth(0.925, 0.935, Math.abs(u * 2 - 1))),
    shade: mix(0.5, 1, t),
  };
}

function gem(u: number, t: number): Sample {
  const s = ellipsoid([0, -0.76, 0.66], [0.085, 0.105, 0.06])(u, t);
  return { ...s, trim: 1 };
}

const CAPE_R = [0.56, 0.82, 1.04, 1.15, 1.22, 1.28];
const CAPE_Y = [-0.6, -0.68, -0.86, -1.1, -1.36, -1.6];
function cape(u: number, t: number): Sample {
  const a = u * TAU;
  const fold = smooth(0.2, 1, t) * (0.035 * Math.sin(9 * a + 0.8) + 0.03 * Math.sin(5 * a + 2) + 0.012 * Math.sin(17 * a));
  // The clasped opening down the front.
  const front = Math.min(a, TAU - a);
  const part = 0.16 * Math.exp(-((front / mix(0.03, 0.2, t)) ** 2)) * smooth(0.08, 0.4, t);
  const r = curve(CAPE_R, t) + fold - part;
  const y = curve(CAPE_Y, t) - 0.05 * Math.sin(t * 2) * Math.cos(a) + smooth(0.6, 1, t) * 0.03 * Math.sin(9 * a + 0.8) + part * 0.9 * t;
  const z = Math.cos(a) * r * 0.86;
  return {
    p: [Math.sin(a) * r * 1.06, y, z],
    line: y * 1.05 - 0.36 * z,
    shade: mix(0.35, 1, smooth(0.05, 0.4, t)) * (1 - 0.55 * clamp(part * 6)),
  };
}

const ROBE_R = [0.7, 0.98, 1.1, 1.22, 1.38, 1.56, 1.78];
function robe(u: number, t: number): Sample {
  const a = u * TAU;
  const fold = smooth(0, 0.5, t) * (0.05 * Math.sin(7 * a + 0.4) + 0.045 * Math.sin(11 * a + 1.9) + 0.03 * Math.sin(4 * a));
  const front = Math.min(a, TAU - a);
  const seam = 0.14 * Math.exp(-((front / 0.07) ** 2));
  const r = curve(ROBE_R, t) + fold - seam;
  const y = mix(-0.95, -4.6, t);
  const z = Math.cos(a) * r * 0.84;
  return {
    p: [Math.sin(a) * r, y, z],
    line: y * 1.05 - 0.36 * z,
    shade: mix(0.25, 1, smooth(0.12, 0.3, t)) * (1 - 0.6 * clamp(seam * 7)),
  };
}

const EYE = { x: 0.25, y: -0.1, z: 0.44 };

export interface Mesh {
  vertices: Float32Array;
  indices: Uint32Array;
}

export function buildWizard(): Mesh {
  const verts: number[] = [];
  const index: number[] = [];

  const add = (fn: (u: number, t: number) => Sample, nu: number, nt: number, part: number, flip = 1) => {
    const base = verts.length / FLOATS_PER_VERTEX;
    const e = 1e-3;
    for (let j = 0; j <= nt; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = i / nu, t = j / nt;
        const s = fn(u, t);
        const du = sub(fn(u + e, t).p, fn(u - e, t).p);
        const t0 = Math.max(t - e, 0), t1 = Math.min(t + e, 1);
        const dt = sub(fn(u, t1).p, fn(u, t0).p);
        const n = normalize(cross(du, dt));
        verts.push(...s.p, n[0] * flip, n[1] * flip, n[2] * flip, s.line, part, s.trim ?? 0, s.shade ?? 1);
      }
    }
    const row = nu + 1;
    for (let j = 0; j < nt; j++)
      for (let i = 0; i < nu; i++) {
        const a = base + j * row + i;
        index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
      }
  };

  add(crown, 128, 120, PART.crown);
  add(brim, 200, 44, PART.brim, -1);
  add(band, 96, 8, PART.band);
  add(ellipsoid([0, -0.04, -0.02], [0.68, 0.58, 0.47]), 48, 32, PART.face);
  add(collar, 200, 48, PART.collar);
  add(gem, 40, 24, PART.gem);
  add(cape, 220, 48, PART.cape, -1);
  add(robe, 220, 60, PART.robe, -1);
  for (const side of [-1, 1]) add(ellipsoid([EYE.x * side, EYE.y, EYE.z], [0.088, 0.165, 0.05]), 32, 24, PART.eyes);

  return { vertices: new Float32Array(verts), indices: new Uint32Array(index) };
}
