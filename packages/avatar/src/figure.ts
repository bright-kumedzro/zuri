/**
 * The body below the neck: trunk, arms, hands and legs as distance fields. Proportions come from a real-human
 * template (an adult about 7.3 heads tall, in head units, measured down from the shoulder line) that each style
 * scales: soft and toon bodies are shorter and chunkier, the realistic body keeps the template.
 */

import type { AvatarParams } from "./params.ts";
import { type SDF, capsule, ellipsoid, roundBox, smax, smin, sphere } from "./sdf.ts";

export type V3 = [number, number, number];

/** A tapered limb segment from a (radius ra) to b (radius rb). */
export interface Limb {
  a: V3;
  b: V3;
  ra: number;
  rb: number;
}

export interface Figure {
  /** Chest, waist and hips, without limbs. */
  trunk: SDF;
  /** The trunk as fabric sees it: smoother, bridging the chest instead of following it. */
  clothTrunk: SDF;
  /** Both arms, shoulder to wrist (mirrored in x). */
  arms: SDF;
  hands: SDF;
  /** Both legs, hip joint to ankle. */
  legs: SDF;
  /**
   * Both arms as sleeves: cut `len` of the way from the shoulder (0) to the wrist (1), grown by `loose`.
   * Negative `len` is no sleeve at all.
   */
  sleeve: (x: number, y: number, z: number, len: number, loose?: number) => number;
  /** Right-side segments (x > 0); the left side mirrors them. */
  upper: Limb;
  fore: Limb;
  thigh: Limb;
  shin: Limb;
  /** Landmark heights. */
  y: { shoulder: number; chest: number; waist: number; hip: number; crotch: number; knee: number; ankle: number; floor: number };
  /** Half-widths and depths of the waist and hips, for waistbands and skirts. */
  waist: { rx: number; rz: number; z: number };
  hip: { rx: number; rz: number; z: number };
  /** Horizontal scale (girth) and vertical scale (length) applied to the template. */
  sx: number;
  sy: number;
  /** Half-width of the whole figure, arms included. */
  halfWidth: number;
}

export interface FigurePlan {
  /** y of the shoulder line (template y = 0). */
  shoulderY: number;
  /** z of the body's center line (the neck's z). */
  z: number;
  /** Girth and length scales relative to the realistic template. */
  sx: number;
  sy: number;
  /** Hand size relative to the template (stylized hands are bigger). */
  hand: number;
  /** Limb thickness relative to the template (stylized limbs are chunkier). */
  limb: number;
  /** Strength of the masculine/feminine body differences: 1 is realistic, lower is more stylized. */
  curve: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (x: number, y: number, z: number, b: V3) => x * b[0] + y * b[1] + z * b[2];

const seg = (x: number, y: number, z: number, l: Limb, grow = 0) => capsule(x, y, z, l.a[0], l.a[1], l.a[2], l.b[0], l.b[1], l.b[2], l.ra + grow, l.rb + grow);

export function buildFigure(p: AvatarParams, plan: FigurePlan): Figure {
  const fem = p.presentation === "feminine";
  const { height, build } = p.figure;
  const sx = plan.sx * build, sy = plan.sy * height;
  const Y0 = plan.shoulderY, Z0 = plan.z;
  /** Template point -> head units. */
  const P = (x: number, y: number, z: number): V3 => [x * sx, Y0 + y * sy, Z0 + z * sx];
  const R = (r: number) => r * sx;

  // Sexual dimorphism: broader shoulders and chest vs. a narrower waist and wider hips. Stylized bodies keep it
  // gentler, with a fuller waist, so they read as chunky characters rather than fashion figures.
  const c = plan.curve;
  // Masculine: a V from broad shoulders down to straight, narrower hips. Feminine: narrower, sloping shoulders, a
  // defined waist and hips wider than the shoulders.
  const shoulderF = fem ? 1 - 0.15 * c : 1 + 0.04 * c;
  const waistF = (fem ? 1 - 0.16 * c : 1 + 0.02 * c) * (1 + 0.1 * (1 - c));
  const hipF = fem ? 1 + 0.12 * c : 1 - 0.07 * c;
  const limbF = (fem ? 1 - 0.18 * c : 1 + 0.05 * c) * plan.limb;
  /** Shoulders slope down more on feminine bodies. */
  const slope = fem ? 0.14 * c : 0;

  // --- Trunk ---
  // Trapezius: rises up the side of the neck and slopes down to the shoulder.
  const trapA = P(0.38 * shoulderF, 0.38, -0.16), trapB = P(1.55 * shoulderF, -0.42 - slope, -0.15);
  const chestC = P(0, -1.55, 0.02), chestR: V3 = [1.42 * shoulderF * sx, 1.8 * sy, 0.98 * sx];
  const pecs = fem
    ? { c: P(0.62, -1.98, 0.42 + 0.1 * c), r: [0.54 * sx, (0.48 + 0.04 * c) * sy, (0.38 + 0.08 * c) * sx] as V3 }
    : { c: P(0.66, -1.22, 0.5), r: [0.8 * sx, 0.5 * sy, 0.42 * sx] as V3 };
  // The feminine waist sits a little higher, and the hips a little lower and fuller behind.
  const waistC = P(0, fem ? -3.1 : -3.25, 0.06), waistR: V3 = [1.2 * waistF * sx, 1.35 * sy, (fem ? 0.8 : 0.88) * sx];
  const hipC = P(0, fem ? -5.0 : -4.9, -0.04), hipR: V3 = [1.5 * hipF * sx, (fem ? 1.14 : 1.08) * sy, 0.96 * sx];
  const gluteC = P(0.6 * hipF, -5.15, fem ? -0.54 : -0.48), gluteR: V3 = [0.74 * hipF * sx, 0.85 * sy, (fem ? 0.66 : 0.6) * sx];
  // Masculine lats widen the back under the arms, for the V.
  const latC = P(0.98 * shoulderF, -1.95, -0.18), latR: V3 = [0.54 * sx, 1.2 * sy, 0.56 * sx];
  const kT = R(0.55);
  const trunkLow = Y0 - 6.05 * sy;
  // Fabric spans the chest: one wide volume across both sides instead of two.
  const bridgeR: V3 = [(pecs.c[0] + pecs.r[0] * 0.8), pecs.r[1] * (fem ? 1.0 : 1.1), pecs.r[2] * (fem ? 0.95 : 0.75)];
  const torsoShape = (x: number, y: number, z: number, cloth: boolean) => {
    // Below the hips the trunk is at least this far away; skip the work.
    if (y < trunkLow - 0.6) return trunkLow - y;
    const ax = Math.abs(x);
    let d = capsule(ax, y, z, trapA[0], trapA[1], trapA[2], trapB[0], trapB[1], trapB[2], R(0.34), R(0.4));
    d = smin(d, ellipsoid(x, y - chestC[1], z - chestC[2], chestR[0], chestR[1], chestR[2]), kT);
    d = smin(d, ellipsoid(ax - pecs.c[0], y - pecs.c[1], z - pecs.c[2], pecs.r[0], pecs.r[1], pecs.r[2]), R(fem ? 0.22 : 0.3));
    if (!fem) d = smin(d, ellipsoid(ax - latC[0], y - latC[1], z - latC[2], latR[0], latR[1], latR[2]), R(0.4));
    // Fabric always contains the body, and bridges across the chest.
    if (cloth) d = smin(d, ellipsoid(x, y - pecs.c[1], z - pecs.c[2] + 0.04 * sx, bridgeR[0], bridgeR[1], bridgeR[2]), R(0.45));
    d = smin(d, ellipsoid(x, y - waistC[1], z - waistC[2], waistR[0], waistR[1], waistR[2]), cloth ? R(fem ? 0.55 : 0.8) : kT);
    d = smin(d, ellipsoid(x, y - hipC[1], z - hipC[2], hipR[0], hipR[1], hipR[2]), kT);
    d = smin(d, ellipsoid(ax - gluteC[0], y - gluteC[1], z - gluteC[2], gluteR[0], gluteR[1], gluteR[2]), R(0.35));
    return d;
  };
  const trunk: SDF = (x, y, z) => torsoShape(x, y, z, false);
  const clothTrunk: SDF = (x, y, z) => torsoShape(x, y, z, true);

  // --- Arms (A-pose, hanging about 12 degrees out, elbows slightly bent forward) ---
  const S = P(1.72 * shoulderF, -0.5 - slope, -0.12);
  const E = P(1.72 * shoulderF + 0.66, -3.45, -0.22);
  const W = P(1.72 * shoulderF + 1.16, -5.8, 0.2);
  const upper: Limb = { a: S, b: E, ra: R(0.5 * limbF), rb: R(0.36 * limbF) };
  const fore: Limb = { a: E, b: W, ra: R(0.4 * limbF), rb: R(0.26 * limbF) };
  // Muscle definition is a realistic trait; stylized arms are smoother tubes.
  const tone = (0.72 + 0.12 * c) * (fem ? 0.94 : 1);
  const delt = P(1.66 * shoulderF, -0.6 - slope, -0.1), deltR = R(0.5 * limbF * (fem ? 0.9 : 1.03) * (0.88 + 0.12 * c));
  const bicep = P(1.72 * shoulderF + 0.32, -1.85, 0.0), bicepR: V3 = [0.46 * limbF * tone * sx, 1.0 * sy, 0.5 * limbF * tone * sx];
  const brach = P(1.72 * shoulderF + 0.75, -4.0, -0.15), brachR: V3 = [0.44 * limbF * tone * sx, 0.95 * sy, 0.42 * limbF * tone * sx];
  const arm = (ax: number, y: number, z: number) => {
    let d = smin(sphere(ax - delt[0], y - delt[1], z - delt[2], deltR), seg(ax, y, z, upper), R(0.35));
    d = smin(d, ellipsoid(ax - bicep[0], y - bicep[1], z - bicep[2], bicepR[0], bicepR[1], bicepR[2]), R(0.25));
    d = smin(d, seg(ax, y, z, fore), R(0.18));
    d = smin(d, ellipsoid(ax - brach[0], y - brach[1], z - brach[2], brachR[0], brachR[1], brachR[2]), R(0.25));
    return d;
  };
  const armIn = S[0] - R(1.4) - 0.6, armLow = W[1] - R(0.6) - 0.6;
  const arms: SDF = (x, y, z) => {
    const ax = Math.abs(x);
    // Well clear of the arm's bounds, the distance to them is a safe stand-in (and big enough not to blend).
    if (ax < armIn || y < armLow) return Math.max(armIn - ax, armLow - y) + 0.6;
    return arm(ax, y, z);
  };

  // --- Hands: palm toward the thigh, fingers together and slightly curled, thumb forward ---
  const hs = plan.hand * Math.sqrt(sx * sy) * (fem ? 0.86 : 1.04);
  const down = norm(sub(W, E));
  const out = norm(cross([0, 0, 1], down)); // palm normal points out (+x); the palm faces -out
  const fwd = cross(down, out);
  const FINGERS = [
    { w: 0.29, l: 0.8, r: 0.1 },
    { w: 0.1, l: 0.9, r: 0.1 },
    { w: -0.09, l: 0.85, r: 0.095 },
    { w: -0.27, l: 0.66, r: 0.085 },
  ];
  const hand = (ax: number, y: number, z: number) => {
    const qx = ax - W[0], qy = y - W[1], qz = z - W[2];
    // Local frame: u = out of the back of the hand, v = along the hand (down), w = forward (thumb side).
    const u = dot3(qx, qy, qz, out) / hs, v = dot3(qx, qy, qz, down) / hs, w = dot3(qx, qy, qz, fwd) / hs;
    let d = roundBox(u + 0.02, v - 0.52, w - 0.02, 0.15, 0.46, 0.4, 0.13);
    for (const f of FINGERS) {
      // Each finger curls in toward the palm (-u) along its length.
      const tipV = 0.98 + f.l, curl = -0.16 - 0.1 * f.l;
      d = smin(d, capsule(u, v, w, 0, 0.9, f.w, curl * 0.5, 0.98 + f.l * 0.55, f.w, f.r * 1.05, f.r), 0.04);
      d = smin(d, capsule(u, v, w, curl * 0.5, 0.98 + f.l * 0.55, f.w, curl, tipV - f.r, f.w * 1.02, f.r, f.r * 0.88), 0.03);
    }
    // Thumb: from the base of the palm, forward and down, resting against the index finger.
    d = smin(d, capsule(u, v, w, -0.06, 0.25, 0.38, -0.2, 0.75, 0.5, 0.13, 0.11), 0.08);
    d = smin(d, capsule(u, v, w, -0.2, 0.75, 0.5, -0.26, 1.08, 0.46, 0.11, 0.095), 0.04);
    // Wrist into the forearm.
    d = smin(d, capsule(u, v, w, 0, -0.35, 0, 0, 0.2, 0, 0.27 * (sx / hs) * limbF, 0.25), 0.12);
    return d * hs;
  };
  const handBound = hs * 2.3;
  const hands: SDF = (x, y, z) => {
    const ax = Math.abs(x);
    const dx = ax - W[0], dy = y - (W[1] - hs * 0.9), dz = z - W[2];
    const far = Math.hypot(dx, dy, dz) - handBound;
    if (far > 0.5) return far;
    return hand(ax, y, z);
  };

  // --- Legs ---
  // The hip joint sits inside the pelvis, so the top of the thigh never bulges past the hips.
  // Wider hips come from the pelvis, not from the thighs spreading apart, so the thighs stay inside the hip line.
  const H = P(0.78 * (fem ? 1 + 0.04 * c : hipF), -5.55, 0), K = P(fem ? 0.78 - 0.08 * c : 0.8, -9.5, 0.06), A = P(fem ? 0.84 - 0.08 * c : 0.88, -13.1, -0.14);
  const thigh: Limb = { a: H, b: K, ra: R(0.86 * (fem ? 1 + 0.03 * c : 1)), rb: R(0.52 * limbF) };
  const shin: Limb = { a: K, b: A, ra: R(0.52 * limbF), rb: R(0.3 * limbF) };
  const quad = P(fem ? 0.82 : 0.84 * hipF, -7.1, 0.16), quadR: V3 = [(fem ? 0.8 : 0.78) * sx, 1.9 * sy, 0.72 * sx];
  const calf = P(0.86, -10.65, -0.24), calfR: V3 = [0.56 * limbF * sx, 1.35 * sy, 0.56 * limbF * sx];
  const legs: SDF = (x, y, z) => {
    if (y > H[1] + R(1.2) + 0.6) return y - H[1] - R(1.2);
    const ax = Math.abs(x);
    let d = seg(ax, y, z, thigh);
    d = smin(d, ellipsoid(ax - quad[0], y - quad[1], z - quad[2], quadR[0], quadR[1], quadR[2]), R(0.4));
    d = smin(d, seg(ax, y, z, shin), R(0.25));
    d = smin(d, ellipsoid(ax - calf[0], y - calf[1], z - calf[2], calfR[0], calfR[1], calfR[2]), R(0.3));
    return d;
  };

  // --- Sleeves ---
  const Lu = len(sub(E, S)), Lf = len(sub(W, E));
  const du = norm(sub(E, S)), df = norm(sub(W, E));
  // A sleeve is the arm itself, grown and cut square across the limb.
  const sleeve = (x: number, y: number, z: number, length: number, loose = 0) => {
    if (length < 0) return Infinity;
    const ax = Math.abs(x);
    if (ax < armIn || y < armLow) return Math.max(armIn - ax, armLow - y) + 0.6;
    const c = length * (Lu + Lf);
    const cut = c <= Lu
      ? dot3(ax - S[0] - du[0] * c, y - S[1] - du[1] * c, z - S[2] - du[2] * c, du)
      : dot3(ax - E[0] - df[0] * (c - Lu), y - E[1] - df[1] * (c - Lu), z - E[2] - df[2] * (c - Lu), df);
    // Fabric bridges the dips between muscles instead of following them.
    const drape = smin(arm(ax, y, z), Math.min(seg(ax, y, z, upper, R(0.08)), seg(ax, y, z, fore, R(0.06))), R(0.3));
    return smax(drape - loose - R(0.02), cut, 0.025);
  };

  const floor = Y0 - 13.8 * sy;
  return {
    trunk,
    clothTrunk,
    arms,
    hands,
    legs,
    sleeve,
    upper,
    fore,
    thigh,
    shin,
    y: { shoulder: Y0, chest: chestC[1], waist: waistC[1], hip: hipC[1], crotch: Y0 - 5.95 * sy, knee: K[1], ankle: A[1], floor },
    waist: { rx: waistR[0], rz: waistR[2], z: waistC[2] },
    hip: { rx: hipR[0], rz: hipR[2], z: hipC[2] },
    sx,
    sy,
    halfWidth: W[0] + hs * 0.8,
  };
}
