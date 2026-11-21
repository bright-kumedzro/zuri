/**
 * Head and body shape as one signed distance field, plus the landmark positions (eyes, mouth, brows,
 * ears) that the other parts attach to. Units: the cranium is ~1 unit in radius; y up, +z faces the viewer.
 */

import type { AvatarParams } from "./params.ts";
import { type SDF, capsule, ellipsoid, smax, smin, sphere } from "./sdf.ts";
import { type Box, surfaceZ } from "./mesher.ts";
import { buildFigure, type Figure, type FigurePlan } from "./figure.ts";

/**
 * "soft" is the Memoji-like default; "toon" is an animated-film look with bigger eyes and head; "real" has
 * realistic proportions, skin and lighting.
 */
export type AvatarStyle = "soft" | "toon" | "real";
/** "bust" is head and shoulders; "full" is the whole figure, standing. */
export type BodyMode = "bust" | "full";

/** How each style scales the realistic body template (see figure.ts). */
const PLANS: Record<AvatarStyle, Omit<FigurePlan, "z">> = {
  soft: { shoulderY: -1.72, sx: 0.6, sy: 0.5, hand: 1.5, limb: 1.14, curve: 0.85 },
  toon: { shoulderY: -1.72, sx: 0.56, sy: 0.4, hand: 1.65, limb: 1.2, curve: 0.8 },
  real: { shoulderY: -2.1, sx: 1, sy: 1, hand: 1, limb: 1, curve: 1 },
};

/** Painted-face projection window, in head units. Realistic faces are longer, so their window reaches lower. */
export function faceWindow(style: AvatarStyle) {
  return style === "real" ? { x0: -1, x1: 1, y0: -1.5, y1: 0.8 } : { x0: -1, x1: 1, y0: -1.2, y1: 0.8 };
}

export const SHOULDER_Y = -1.72;
/** Where the bust is cut off. */
export const BODY_BOTTOM = -2.25;

export interface Rig {
  style: AvatarStyle;
  bodyMode: BodyMode;
  /** The body below the neck, for full-body and realistic avatars (null for soft and toon busts). */
  figure: Figure | null;
  /** Shoulder line height. */
  shoulderY: number;
  /** Where the bust is cut off, or the floor for full bodies. */
  cut: number;
  /** Bounds for clothes. */
  clothBox: Box;
  /** Skin surface: head, neck and shoulders. */
  body: SDF;
  bodyBox: Box;
  /** Head without features or neck, for offsetting beards. */
  face: SDF;
  /** Cranium ellipsoid only, for offsetting hair. */
  skull: SDF;
  skullCenter: [number, number, number];
  /** Upper torso, for offsetting clothes. */
  torso: SDF;
  neck: { radius: number; top: number; z: number };
  /** Right eye (+x); the left eye mirrors it. */
  eye: { x: number; y: number; z: number; r: number };
  mouth: { y: number; z: number; w: number };
  browY: number;
  ear: { x: number; y: number; z: number; h: number };
  noseTip: [number, number, number];
}

export function buildRig(p: AvatarParams, style: AvatarStyle = "soft", bodyMode: BodyMode = "bust"): Rig {
  const masc = p.presentation === "masculine";
  const toon = style === "toon";
  const real = style === "real";
  const { width: fw, jaw: jw, chin: ch, ears: er } = p.face;
  // Toon: rounder cheeks and a slightly fuller cranium, so the head reads bigger and friendlier.
  const ck = p.face.cheeks * (toon ? 1.12 : 1);
  // Realistic heads are narrower and taller, with a longer lower face.
  const skullW = toon ? 0.95 : real ? 0.86 : 0.92, skullH = toon ? 1.04 : real ? 1.03 : 1;
  const smileCheek = p.expression === "grin" || p.expression === "laugh" ? 1.08 : p.expression === "smile" || p.expression === "wink" ? 1.04 : 1;

  const skullCenter: [number, number, number] = [0, 0.15, -0.05];
  const { forehead: fo, jawSquare: sq, chinPoint: cp, cheekbones: cb, crown } = p.face;
  const fh = p.face.height * (real ? 1.08 : 1);
  // A taller forehead raises and enlarges the cranium; `crown` widens or narrows it (heart vs diamond).
  const skull: SDF = (x, y, z) => ellipsoid(x, y - 0.15 - 0.08 * (fo - 1), z + 0.05, skullW * fw * crown, skullH * (0.94 + 0.06 * fo), 0.98);
  // The lower face (below the eyes) stretches with face height: `ly` is y in an un-stretched face.
  const pivot = 0.1;
  const ly = (y: number) => (y < pivot ? pivot + (y - pivot) / fh : y);
  const toY = (v: number) => (v < pivot ? pivot + (v - pivot) * fh : v);

  const face: SDF = (x, y, z) => {
    let d = skull(x, y, z);
    const v = ly(y), ax = Math.abs(x);
    // Lower face narrows toward the chin: square jaws barely taper, pointed ones taper a lot.
    const taper = 1 + (0.42 - 0.36 * sq) * Math.min(1, Math.max(0, -(v + 0.3)));
    d = smin(d, ellipsoid(x * taper, v + 0.34, z - 0.1, 0.76 * jw * fw, 0.72, 0.8), 0.4);
    // Jaw corners (gonial angle), only for squarer jaws.
    // A firm angle under the ear rather than a bulge: small, high, and blended in.
    if (sq > 0.05) d = smin(d, ellipsoid(ax - 0.5 * jw * fw, v + 0.6, z + 0.02, 0.19, 0.17, 0.27) + 0.14 * (1 - sq), 0.2);
    // Chin: narrower and more forward when pointed, broad and flat when not.
    d = smin(d, ellipsoid(x, v + 0.84 + 0.07 * (ch - 1), z - 0.34 - 0.05 * cp, 0.32 * jw * (masc ? 1.12 : 1) * (1 - 0.55 * cp), 0.2 * ch, 0.26), 0.3);
    d = smin(d, ellipsoid(ax - 0.42 * fw, v + 0.2, z - 0.44, 0.27 * ck * smileCheek, 0.23 * ck, 0.28 * ck * smileCheek), 0.22);
    // Cheekbones: a ridge below and beside the eyes.
    // Cheekbones widen the mid-face smoothly rather than sticking out as bumps.
    d = smin(d, ellipsoid(ax - 0.4 * fw, y + 0.08, z - 0.26, 0.34 + 0.16 * (cb - 1), 0.16, 0.3), 0.14 + 0.1 * (cb - 0.8));
    // Realistic faces: a defined cheekbone under the outer eye.
    if (real) d = smin(d, ellipsoid(ax - 0.43 * fw, y + 0.16, z - 0.36, 0.26 * cb, 0.1, 0.22), 0.1);
    return d;
  };

  // Landmarks, measured on the featureless face.
  // Real eyes are about a fifth of the head's width, with one eye's width between them.
  const r = (toon ? 0.215 : real ? 0.134 : 0.165) * (real ? 1 + (p.eyes.size - 1) * 0.5 : p.eyes.size);
  const ex = (toon ? 0.36 : real ? 0.31 : 0.335) * p.eyes.spacing * fw;
  const ey = (toon ? 0.0 : real ? 0.04 : 0.02) + p.eyes.y;
  const ez = surfaceZ(face, ex, ey) - (real ? 0.72 : 0.62) * r;
  const browY = ey + r + (real ? 0.12 : 0.13) - 0.02 * p.face.browRidge;
  // The brow ridge sits on the face above the eyes; measure where.
  const ridgeZ = surfaceZ(face, 0.3 * fw, browY + 0.02) - 0.09;
  const nl = p.nose.length;
  const my = toY(-0.53 - 0.06 * (nl - 1));
  const mz = surfaceZ(face, 0, my);
  const mw = 0.2 * p.mouth.width * (toon ? 1.15 : real ? 0.95 : 1);

  // Toon noses are bigger and rounder.
  const ns = p.nose.size * (toon ? 1.22 : real ? 1.1 : 1), nw = p.nose.width * (toon ? 1.08 : real ? 0.95 : 1);
  const tipY = toY(-0.31 - 0.12 * (nl - 1));
  const nzTip = surfaceZ(face, 0, tipY + 0.01) + 0.1 * ns;
  // A higher bridge stands further out from the face.
  const nzTop = surfaceZ(face, 0, ey) - 0.06 + 0.05 * (p.nose.bridge - 1);
  const noseTip: [number, number, number] = [0, tipY, nzTip];
  const nzWing = surfaceZ(face, 0.1, tipY - 0.02);

  // Ears sit on the actual side of the head, which now varies with face shape.
  const earY = -0.02, earZ = -0.1, earH = 0.21 * er;
  let earX = 0.9 * fw;
  for (let x = 1.4; x > 0.4; x -= 0.005) if (face(x, earY, earZ) < 0) { earX = x - 0.015; break; }
  // A slimmer neck and shoulders make the toon head look larger without changing the framing.
  const neckR = real ? (masc ? 0.54 : 0.45) : (masc ? 0.4 : 0.35) * (toon ? 0.86 : 1);
  const shoulderW = (masc ? 0.98 : 0.84) * (toon ? 0.9 : 1);

  const ridge = p.face.browRidge;
  const head: SDF = (x, y, z) => {
    let d = face(x, y, z);
    const ax = Math.abs(x);
    // Brow ridge: a soft shelf above the eyes (mostly masculine faces).
    if (ridge > 0.1 && z > 0.2 && Math.abs(y - browY) < 0.3) d = smin(d, ellipsoid(x, y - browY - 0.03, z - ridgeZ, 0.58 * fw, 0.075, 0.13) + 0.06 * (1 - ridge), 0.09);
    // Nose: bridge-to-tip cone plus nostril wings.
    if (z > 0.3 && y < ey + 0.25 && y > tipY - 0.3 && ax < 0.35) {
      let n = capsule(x, y, z, 0, ey, nzTop, 0, tipY + 0.03 * (ns - 1), nzTip - 0.05, 0.045, 0.085 * nw * ns);
      n = smin(n, ellipsoid(ax - 0.085 * nw * ns, y - tipY + 0.025, z - nzWing, 0.068 * ns * nw, 0.055 * ns, 0.06 * ns), 0.05);
      d = smin(d, n, 0.07);
      // Realistic noses have nostrils.
      if (real && y < tipY - 0.01) d = smax(d, -ellipsoid(ax - 0.058 * nw * ns, y - tipY + 0.085, z - nzTip + 0.1, 0.026 * ns, 0.016 * ns, 0.045 * ns), 0.025);
    }
    // Lips: soft volumes the painted mouth sits on.
    if (z > 0.3 && y < my + 0.18 && y > my - 0.22 && ax < 0.4) {
      const lip = Math.min(
        ellipsoid(x, y - my - 0.035, z - mz + 0.035, mw * 1.05, 0.03 + 0.02 * p.mouth.lips, 0.06),
        ellipsoid(x, y - my + 0.045, z - mz + 0.04, mw * 0.9, 0.035 + 0.022 * p.mouth.lips, 0.06),
      );
      d = smin(d, lip, 0.05);
    }
    // Ears with a concave bowl.
    if (ax > 0.6 && Math.abs(y - earY) < 0.4) {
      let e = ellipsoid(ax - earX, y - earY, z - earZ, 0.085, earH, 0.15 * er);
      e = smax(e, -ellipsoid(ax - earX - 0.075, y - earY, z - earZ + 0.02, 0.05, earH * 0.68, 0.095 * er), 0.03);
      d = smin(d, e, 0.05);
    }
    return d;
  };

  const torso: SDF = (x, y, z) => {
    // Shoulders slope down from the neck.
    let d = capsule(x, y + 0.08 * x * x, z, -shoulderW, SHOULDER_Y, -0.2, shoulderW, SHOULDER_Y, -0.2, 0.36);
    d = smin(d, ellipsoid(x, y - SHOULDER_Y + 0.6, z + 0.16, shoulderW + 0.34, 0.8, 0.56), 0.3);
    return d;
  };

  /** Head with eye sockets. */
  const socketed: SDF = (x, y, z) => {
    let d = head(x, y, z);
    const dx = Math.abs(x) - ex;
    if (Math.abs(dx) < 0.4 && Math.abs(y - ey) < 0.4) d = smax(d, -sphere(dx, y - ey, z - ez, r + (real ? 0.012 : 0.006)), real ? 0.05 : 0.035);
    return d;
  };

  // Soft and toon busts keep their original shoulders, so existing avatars render exactly as before.
  if (real || bodyMode === "full") return figureRig();

  const body: SDF = (x, y, z) => {
    let d = socketed(x, y, z);
    const neck = capsule(x, y, z, 0, -0.45, -0.22, 0, SHOULDER_Y + 0.1, -0.18, neckR);
    d = smin(d, neck, 0.22);
    d = smin(d, torso(x, y, z), 0.4);
    return Math.max(d, BODY_BOTTOM - y);
  };

  return {
    style,
    bodyMode,
    figure: null,
    shoulderY: SHOULDER_Y,
    cut: BODY_BOTTOM,
    clothBox: { min: [-1.85, BODY_BOTTOM - 0.06, -1.15], max: [1.85, SHOULDER_Y + 0.9, 1.05] },
    body,
    bodyBox: { min: [-1.6, BODY_BOTTOM - 0.02, -1.15], max: [1.6, 1.4, 1.4] },
    face: head,
    skull,
    skullCenter,
    torso,
    neck: { radius: neckR, top: -0.45, z: -0.2 },
    eye: { x: ex, y: ey, z: ez, r },
    mouth: { y: my, z: mz, w: mw },
    browY,
    ear: { x: earX, y: earY, z: earZ, h: earH },
    noseTip,
  };

  /** Rig with a full figure below the neck: realistic busts and every full body. */
  function figureRig(): Rig {
    const fig = buildFigure(p, { ...PLANS[style], z: -0.2 });
    const sY = fig.y.shoulder;
    const full = bodyMode === "full";
    // Realistic busts stop mid-chest; full bodies at the floor.
    const cut = full ? fig.y.floor : sY - 2.35 * fig.sy;
    const neckTop = real ? -0.55 : -0.45;
    const adam = real && masc;
    const ftorso: SDF = (x, y, z) => Math.min(fig.trunk(x, y, z), fig.sleeve(x, y, z, 1));
    // Nothing of the head reaches below this, so points under it skip the (costly) face.
    const headLow = my - 0.62;
    const body: SDF = (x, y, z) => {
      if (!full && y < cut - 0.05) return cut - y;
      let d = y < headLow - 0.45 ? headLow - y : socketed(x, y, z);
      let neck = capsule(x, y, z, 0, neckTop, -0.24, 0, sY + 0.1, -0.2, neckR);
      // Laryngeal prominence on masculine realistic necks.
      if (adam) neck = smin(neck, ellipsoid(x, y + 1.62, z + 0.22 - neckR + 0.04, 0.09, 0.13, 0.1), 0.06);
      d = smin(d, neck, real ? 0.18 : 0.22);
      d = smin(d, fig.trunk(x, y, z), real ? 0.32 : 0.36);
      d = smin(d, fig.arms(x, y, z), 0.3 * fig.sx);
      if (full) {
        d = smin(d, fig.hands(x, y, z), 0.06 * fig.sx);
        d = smin(d, fig.legs(x, y, z), 0.3 * fig.sx);
      }
      return full ? d : Math.max(d, cut - y);
    };
    const hw = fig.halfWidth + 0.15;
    const back = Math.min(-1.15, -0.2 - 1.3 * fig.sx);
    return {
      style,
      bodyMode,
      figure: fig,
      shoulderY: sY,
      cut,
      clothBox: { min: [-hw - 0.2, cut - 0.08, back - 0.25], max: [hw + 0.2, sY + 0.9, Math.max(1.05, -0.2 + 1.25 * fig.sx)] },
      body,
      bodyBox: { min: [-hw, full ? fig.y.ankle - 0.5 * fig.sy : cut - 0.02, back], max: [hw, 1.4, 1.4] },
      face: head,
      skull,
      skullCenter,
      torso: ftorso,
      neck: { radius: neckR, top: neckTop, z: -0.2 },
      eye: { x: ex, y: ey, z: ez, r },
      mouth: { y: my, z: mz, w: mw },
      browY,
      ear: { x: earX, y: earY, z: earZ, h: earH },
      noseTip,
    };
  }
}
