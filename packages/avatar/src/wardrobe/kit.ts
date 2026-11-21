/**
 * Tailoring helpers shared by every garment: the torso to offset fabric from, the neck hole, the neckline the
 * collars sit on, and the front surface of a layer (for ties, plackets and buttons). Units match head.ts.
 */

import type { AvatarParams } from "../params.ts";
import { BODY_BOTTOM, type Rig } from "../head.ts";
import { surfaceZ } from "../mesher.ts";
import { type SDF, capsule, ellipsoid, smax, smin, torus } from "../sdf.ts";

export interface Kit {
  rig: Rig;
  /** Fabric `offset` units off the torso (and the sleeves and robe skirt, on figure rigs). */
  shell: (x: number, y: number, z: number, offset?: number) => number;
  /** Vertical capsule through the neck, for cutting neck holes of radius r. */
  neckHole: (x: number, y: number, z: number, r: number) => number;
  /** Torus following the tilted neckline, for ribbed collars and bands. */
  ring: (x: number, y: number, z: number, R: number, r: number, lift?: number) => number;
  /** Front neckline height, back neckline height, and their middle. */
  yF: number;
  yB: number;
  cy: number;
  /** Neck radius and center z; the default neck-hole radius. */
  nr: number;
  nz: number;
  holeR: number;
  /** Front surface z at x = 0 of a layer, for y from `top` down to the hem. */
  frontZ: (layer: SDF, top: number) => (y: number) => number;
  /** A button lying on a layer at (x, y). */
  button: (layer: SDF, x: number, y: number, r?: number) => SDF;
  /** Where V openings close and front details end: the bottom of the bust, or mid-chest on a full figure. */
  bottom: number;
  /** Where the garment ends: `bottom` on a bust, the hips (or lower, for robes) on a full body. */
  hem: number;
  /** True on full-body avatars. */
  full: boolean;
}

/** Sleeve length as a fraction of the arm (shoulder 0 -> wrist 1); negative is sleeveless. */
const SLEEVES: Record<string, number> = {
  tee: 0.3, vneck: 0.3, shirt: 0.3, tank: -1, scrubs: 0.3, ankara: 0.36, kente: -1, wrap: 0.8, blouse: 0.9,
};
/** How far down a full-body garment reaches, in template units below the shoulder (hips = 4.7). */
const LENGTHS: Record<string, number> = {
  kaftan: 11.4, agbada: 12.2, labcoat: 8.6, chef: 5.0, kente: 10.4, suit: 5.1, blazer: 5.0, denim: 4.6, cardigan: 5.0,
};

export function makeKit(p: AvatarParams, rig: Rig): Kit {
  const nr = rig.neck.radius, nz = rig.neck.z;
  const holeR = nr + 0.06;
  const fig = rig.figure;
  const full = rig.bodyMode === "full";
  const SY = rig.shoulderY;
  const id = p.outfit.style;
  const sleeveLen = SLEEVES[id] ?? 0.95;
  const hem = fig && full ? SY - (LENGTHS[id] ?? 4.7) * fig.sy : rig.cut;
  // Robes below the hips flare out from the hips like a skirt.
  const robe = fig && full && hem < fig.y.crotch;
  const flare = 0.07 * fig?.sx!;
  const skirt = (x: number, y: number, z: number, offset: number) => {
    const f = fig!;
    const t = Math.max(0, f.y.hip - y);
    // Wider and more flared than any skirt or trousers underneath, so they stay inside.
    const rx = Math.max(f.hip.rx * 1.08, f.thigh.a[0] + f.thigh.ra) + offset + 0.18 * f.sx + t * flare * 2.5;
    const rz = f.hip.rz * 1.14 + offset + 0.08 * f.sx + t * flare * 1.6;
    const d = (Math.hypot(x / rx, (z - f.hip.z) / rz) - 1) * Math.min(rx, rz);
    return Math.max(d, y - f.y.hip);
  };
  const shell = !fig
    ? (x: number, y: number, z: number, offset = 0.055) => rig.torso(x, y, z) - offset
    : (x: number, y: number, z: number, offset = 0.055) => {
        let d = fig.clothTrunk(x, y, z) - offset;
        if (robe) d = smin(d, skirt(x, y, z, offset), 0.3 * fig.sx);
        // The hem cuts the body of the garment; sleeves run to their own length.
        // Sleeves blend into the body of the garment at the shoulder seam, without a crease.
        return smin(smax(d, hem - y, 0.025), fig.sleeve(x, y, z, sleeveLen, 0.02 * fig.sx) - offset, 0.22 * fig.sx);
      };
  const neckHole = (x: number, y: number, z: number, r: number) => capsule(x, y, z, 0, SY + 0.8, nz, 0, SY - 0.45, nz + 0.05, r);
  // Where the fabric meets the neck, front and back (same probe as the original tops).
  const probe = (z: number) => {
    for (let y = SY + 0.6; y > SY - 0.9; y -= 0.005) if (shell(0, y, z) < 0) return y;
    return SY;
  };
  const yF = probe(nz + holeR + 0.005), yB = probe(nz - holeR - 0.005);
  const cy = (yF + yB) / 2;
  const tilt = Math.atan2(yB - yF, 2 * holeR);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const ring = (x: number, y: number, z: number, R: number, r: number, lift = 0) => {
    const dy = y - cy - lift, dz = z - nz;
    return torus(x, dy * ct + dz * st, dz * ct - dy * st, R, r);
  };
  // Start marching in front of the chest (further out on realistic chests).
  const zs = fig ? 2 : 1.5;
  const frontZ = (layer: SDF, top: number) => {
    const step = 0.01, n = Math.ceil((top - Math.min(BODY_BOTTOM, hem) + 0.1) / step);
    const table: number[] = [];
    for (let i = 0; i <= n; i++) table.push(surfaceZ(layer, 0, top - i * step, zs, -0.5));
    return (y: number) => {
      const f = Math.min(n - 0.001, Math.max(0, (top - y) / step)), i = Math.floor(f);
      return table[i]! + (table[i + 1]! - table[i]!) * (f - i);
    };
  };
  const button = (layer: SDF, x: number, y: number, r = 0.032): SDF => {
    const z0 = surfaceZ(layer, x, y, zs, -0.5);
    return (px, py, pz) => ellipsoid(px - x, py - y, pz - z0 - 0.004, r, r, r * 0.5);
  };
  const bottom = fig ? SY - 2.35 * fig.sy : BODY_BOTTOM;
  return { rig, shell, neckHole, ring, yF, yB, cy, nr, nz, holeR, frontZ, button, bottom, hem: fig && full ? hem : bottom, full };
}

/** Garment output: the fabric field, which palette entry each surface point gets, and optional colors. */
export interface GarmentShape {
  sdf: SDF;
  /** 0 = main color, 1 = accent, 2 = white, 3+ = `extra[i - 3]`. */
  region: (x: number, y: number, z: number) => number;
  /** Extra colors (prints, gold buttons) as `#rrggbb`, addressed by region 3, 4, … */
  extra?: string[];
  /** Override the main color (a suit jacket is a deep shade of the outfit color). */
  main?: string;
  cell?: number;
}

/** What the flat (SVG) renderer hands a garment. */
export interface FlatKit {
  CX: number;
  /** Shoulder line y. */
  s: number;
  color: string;
  accent: string;
  /** The outfit color, darker. */
  shade: string;
  skin: string;
  print: readonly string[];
  mix: (a: string, b: string, t: number) => string;
  /** Unique id prefix for clip paths. */
  id: string;
}

export interface FlatGarment {
  /** SVG drawn over the torso fill. */
  body: string;
  /** SVG drawn behind the neck (hoods, robes). */
  behind?: string;
  /** Torso outline to fill with the main color; default is the standard shoulders. */
  torso?: string;
}

export interface Garment {
  build: (p: AvatarParams, k: Kit) => GarmentShape;
  flat: (p: AvatarParams, f: FlatKit) => FlatGarment;
}
