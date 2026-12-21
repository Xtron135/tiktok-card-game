/**
 * Pose presets for "Same character, new pose" (local ComfyUI): OpenPose skeletons drawn the way the OpenPose
 * ControlNet expects (black background, 18 COCO keypoints, the standard limb colours). The figure is drawn in a
 * 2:3 box centred in the output, so the same pose works for square, portrait and landscape images.
 * Keypoints are [x, y] in that box (0..1). "Right"/"left" are the character's own: right side = image left.
 */
import sharp from 'sharp';
import { StudioError } from './projects.ts';

type P = [number, number] | null;
/** 0 nose, 1 neck, 2 R shoulder, 3 R elbow, 4 R wrist, 5 L shoulder, 6 L elbow, 7 L wrist, 8 R hip, 9 R knee, 10 R ankle, 11 L hip, 12 L knee, 13 L ankle, 14 R eye, 15 L eye, 16 R ear, 17 L ear */
type Pose = { id: string; name: string; hint: string; k: P[] };

/** Head points (nose, eyes, ears) around a nose position. */
const head = (x: number, y: number, turn = 0): { nose: P; reye: P; leye: P; rear: P; lear: P } => ({
  nose: [x, y], reye: [x - 0.025 + turn, y - 0.015], leye: [x + 0.025 + turn, y - 0.015], rear: [x - 0.05 + turn * 2, y - 0.005], lear: [x + 0.05 + turn * 2, y - 0.005],
});
function pose(id: string, name: string, hint: string, h: ReturnType<typeof head>, b: { neck: P; rs: P; re: P; rw: P; ls: P; le: P; lw: P; rh: P; rk: P; ra: P; lh: P; lk: P; la: P }): Pose {
  return { id, name, hint, k: [h.nose, b.neck, b.rs, b.re, b.rw, b.ls, b.le, b.lw, b.rh, b.rk, b.ra, b.lh, b.lk, b.la, h.reye, h.leye, h.rear, h.lear] };
}
const legsStand = { rh: [0.44, 0.52] as P, rk: [0.43, 0.7] as P, ra: [0.42, 0.9] as P, lh: [0.56, 0.52] as P, lk: [0.57, 0.7] as P, la: [0.58, 0.9] as P };
const legsWide = { rh: [0.44, 0.52] as P, rk: [0.37, 0.7] as P, ra: [0.31, 0.9] as P, lh: [0.56, 0.52] as P, lk: [0.63, 0.7] as P, la: [0.69, 0.9] as P };

export const POSES: Pose[] = [
  pose('standing', 'Standing tall', 'standing, confident, full body', head(0.5, 0.15), { neck: [0.5, 0.24], rs: [0.4, 0.25], re: [0.37, 0.38], rw: [0.36, 0.5], ls: [0.6, 0.25], le: [0.63, 0.38], lw: [0.64, 0.5], ...legsStand }),
  pose('lunge', 'Attack lunge →', 'lunging forward, thrusting weapon to the right, dynamic attack', head(0.6, 0.2, 0.01), { neck: [0.56, 0.28], rs: [0.47, 0.29], re: [0.39, 0.37], rw: [0.32, 0.44], ls: [0.64, 0.29], le: [0.75, 0.3], lw: [0.88, 0.29], rh: [0.47, 0.53], rk: [0.34, 0.67], ra: [0.2, 0.84], lh: [0.57, 0.53], lk: [0.71, 0.65], la: [0.73, 0.86] }),
  pose('slash', 'Overhead strike', 'weapon raised above head with both hands, about to strike down', head(0.5, 0.2), { neck: [0.5, 0.28], rs: [0.4, 0.29], re: [0.4, 0.17], rw: [0.5, 0.07], ls: [0.6, 0.29], le: [0.62, 0.17], lw: [0.53, 0.08], ...legsWide }),
  pose('block', 'Blocking', 'guarding, weapon held up vertically in front of the body, defensive stance', head(0.5, 0.15), { neck: [0.5, 0.24], rs: [0.4, 0.25], re: [0.37, 0.37], rw: [0.47, 0.31], ls: [0.6, 0.25], le: [0.63, 0.37], lw: [0.53, 0.32], ...legsWide }),
  pose('cast', 'Casting a spell', 'both arms raised, casting a spell, magic energy', head(0.5, 0.16), { neck: [0.5, 0.25], rs: [0.4, 0.26], re: [0.32, 0.17], rw: [0.28, 0.07], ls: [0.6, 0.26], le: [0.68, 0.17], lw: [0.72, 0.07], ...legsStand }),
  pose('point', 'Pointing / aiming →', 'one arm stretched out to the right, pointing or aiming', head(0.52, 0.15, 0.01), { neck: [0.5, 0.24], rs: [0.4, 0.25], re: [0.37, 0.38], rw: [0.38, 0.5], ls: [0.6, 0.25], le: [0.73, 0.25], lw: [0.87, 0.24], ...legsStand }),
  pose('kneel', 'Kneeling', 'kneeling on one knee', head(0.5, 0.3), { neck: [0.5, 0.38], rs: [0.4, 0.39], re: [0.37, 0.51], rw: [0.38, 0.62], ls: [0.6, 0.39], le: [0.64, 0.51], lw: [0.63, 0.62], rh: [0.44, 0.63], rk: [0.4, 0.86], ra: [0.26, 0.89], lh: [0.56, 0.63], lk: [0.67, 0.72], la: [0.67, 0.89] }),
  pose('jump', 'Jumping attack', 'leaping into the air, one arm raised to strike', head(0.5, 0.1), { neck: [0.5, 0.18], rs: [0.4, 0.19], re: [0.32, 0.29], rw: [0.24, 0.32], ls: [0.6, 0.19], le: [0.66, 0.11], lw: [0.72, 0.02], rh: [0.45, 0.44], rk: [0.38, 0.57], ra: [0.45, 0.7], lh: [0.55, 0.44], lk: [0.63, 0.54], la: [0.67, 0.68] }),
  pose('run', 'Running →', 'running to the right, motion', head(0.56, 0.15, 0.01), { neck: [0.54, 0.24], rs: [0.45, 0.25], re: [0.52, 0.36], rw: [0.6, 0.31], ls: [0.62, 0.25], le: [0.56, 0.37], lw: [0.48, 0.44], rh: [0.47, 0.51], rk: [0.37, 0.64], ra: [0.26, 0.72], lh: [0.56, 0.51], lk: [0.66, 0.65], la: [0.62, 0.86] }),
  pose('hurt', 'Hurt / knocked back', 'staggering backwards, hurt, recoiling from a hit', head(0.42, 0.2, -0.01), { neck: [0.45, 0.27], rs: [0.36, 0.28], re: [0.27, 0.35], rw: [0.21, 0.28], ls: [0.56, 0.28], le: [0.58, 0.4], lw: [0.52, 0.47], rh: [0.48, 0.53], rk: [0.42, 0.7], ra: [0.38, 0.88], lh: [0.58, 0.53], lk: [0.63, 0.7], la: [0.71, 0.87] }),
  pose('victory', 'Victory', 'triumphant, one fist raised in victory', head(0.5, 0.15), { neck: [0.5, 0.24], rs: [0.4, 0.25], re: [0.33, 0.36], rw: [0.41, 0.47], ls: [0.6, 0.25], le: [0.66, 0.15], lw: [0.64, 0.04], ...legsStand }),
  pose('portrait', 'Close-up (upper body)', 'upper body portrait, close-up', head(0.5, 0.3), { neck: [0.5, 0.45], rs: [0.22, 0.52], re: [0.14, 0.9], rw: null, ls: [0.78, 0.52], le: [0.86, 0.9], lw: null, rh: null, rk: null, ra: null, lh: null, lk: null, la: null }),
];
for (const p of POSES.filter((x) => x.id === 'portrait')) {
  // close-up: a bigger head
  const [nx, ny] = p.k[0]!;
  p.k[14] = [nx - 0.07, ny - 0.05]; p.k[15] = [nx + 0.07, ny - 0.05]; p.k[16] = [nx - 0.14, ny - 0.02]; p.k[17] = [nx + 0.14, ny - 0.02];
}

const LIMBS: [number, number][] = [[1, 2], [1, 5], [2, 3], [3, 4], [5, 6], [6, 7], [1, 8], [8, 9], [9, 10], [1, 11], [11, 12], [12, 13], [1, 0], [0, 14], [14, 16], [0, 15], [15, 17]];
const COLORS = [[255, 0, 0], [255, 85, 0], [255, 170, 0], [255, 255, 0], [170, 255, 0], [85, 255, 0], [0, 255, 0], [0, 255, 85], [0, 255, 170], [0, 255, 255], [0, 170, 255], [0, 85, 255], [0, 0, 255], [85, 0, 255], [170, 0, 255], [255, 0, 255], [255, 0, 170], [255, 0, 85]];
const rgb = (c: number[], a = 1) => `rgb(${c.map((v) => Math.round(v * a)).join(',')})`;

export const poseList = () => POSES.map(({ id, name, hint }) => ({ id, name, hint }));
export function getPose(id: string): Pose {
  const p = POSES.find((x) => x.id === id);
  if (!p) throw new StudioError(`Unknown pose "${id}"`);
  return p;
}

/** SVG of the skeleton at width x height (the figure fills a centred 2:3 box). */
export function poseSvg(id: string, width: number, height: number): string {
  const p = getPose(id);
  const bh = Math.min(height, width * 1.5);
  const bw = bh / 1.5;
  const ox = (width - bw) / 2;
  const oy = (height - bh) / 2;
  const pt = (k: P) => (k ? [ox + k[0] * bw, oy + k[1] * bh] as const : null);
  const sw = Math.max(2, bh * 0.012);
  const parts: string[] = [`<rect width="${width}" height="${height}" fill="black"/>`];
  LIMBS.forEach(([a, b], i) => {
    const A = pt(p.k[a] ?? null); const B = pt(p.k[b] ?? null);
    if (A && B) parts.push(`<line x1="${A[0].toFixed(1)}" y1="${A[1].toFixed(1)}" x2="${B[0].toFixed(1)}" y2="${B[1].toFixed(1)}" stroke="${rgb(COLORS[i]!, 0.6)}" stroke-width="${(sw * 2).toFixed(1)}" stroke-linecap="round"/>`);
  });
  p.k.forEach((k, i) => { const A = pt(k); if (A) parts.push(`<circle cx="${A[0].toFixed(1)}" cy="${A[1].toFixed(1)}" r="${(sw * 1.4).toFixed(1)}" fill="${rgb(COLORS[i]!)}"/>`); });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
}
export async function posePng(id: string, width: number, height: number): Promise<Buffer> {
  return sharp(Buffer.from(poseSvg(id, width, height))).png().toBuffer();
}
