/** Full-body clothing below the waist: trousers, jeans, shorts and skirts, plus shoes. */

import type { AvatarParams } from "../params.ts";
import type { Rig } from "../head.ts";
import type { Box } from "../mesher.ts";
import { type SDF, capsule, ellipsoid, noise3, roundBox, smax, smin } from "../sdf.ts";

export interface LowerShape {
  sdf: SDF;
  box: Box;
  cell: number;
  /** 0 = main color, 1 = second color, 2 = third color (see `colors`). */
  region: (x: number, y: number, z: number) => number;
  colors: [string, string, string];
}

const STITCH = "#c9843a";

/** Trousers, jeans, shorts or a skirt for a full-body rig. */
export function buildBottoms(p: AvatarParams, rig: Rig): LowerShape | null {
  const f = rig.figure;
  if (!f || rig.bodyMode !== "full") return null;
  const { thigh, shin } = f;
  const s = f.sx;
  const kind = p.lower.style;
  // Waistband sits a little below the navel, under the top's hem.
  const top = f.y.hip + 0.45 * (f.y.waist - f.y.hip);
  const fold = (x: number, y: number, z: number) => 0.012 * s * noise3(x * 2.4 / s, y * 1.6 / s, z * 2.4 / s);
  const pelvis = (x: number, y: number, z: number, off: number) => smax(f.trunk(x, y, z) - off, y - top, 0.02);

  if (kind === "skirt") {
    const hem = f.y.knee + 0.2 * (f.y.hip - f.y.knee);
    // The skirt's cross-section is an ellipse that flares out below the hips. At each height, grow it until it
    // contains the whole outline of the legs, so stylized (chunkier) thighs never poke through.
    const base = (y: number) => {
      const t = Math.max(0, f.y.hip - y);
      return [f.hip.rx * 1.03 + 0.05 * s + t * 0.2 * s, f.hip.rz * 1.06 + 0.04 * s + t * 0.1 * s] as const;
    };
    const N = 24, grow: number[] = [];
    for (let i = 0; i <= N; i++) {
      const y = f.y.hip + (hem - f.y.hip) * (i / N);
      const [bx, bz] = base(y);
      // The thigh's axis at this height, then the outline around it.
      const u = Math.min(1, Math.max(0, (thigh.a[1] - y) / (thigh.a[1] - thigh.b[1])));
      const cx = thigh.a[0] + (thigh.b[0] - thigh.a[0]) * u, cz = thigh.a[2] + (thigh.b[2] - thigh.a[2]) * u;
      let k = 1;
      for (let a = 0; a < 16; a++) {
        const dx = Math.cos((a / 16) * Math.PI * 2), dz = Math.sin((a / 16) * Math.PI * 2);
        let r = 0;
        while (r < 4 && f.legs(cx + dx * r, y, cz + dz * r) < 0) r += 0.01;
        const px = cx + dx * r, pz = cz + dz * r;
        k = Math.max(k, Math.hypot(px / bx, (pz - f.hip.z) / bz) + 0.05 * s / Math.min(bx, bz));
      }
      grow.push(k);
    }
    const growAt = (y: number) => {
      const u = Math.min(N, Math.max(0, ((y - f.y.hip) / (hem - f.y.hip)) * N)), i = Math.min(N - 1, Math.floor(u));
      return grow[i]! + (grow[i + 1]! - grow[i]!) * (u - i);
    };
    const sdf: SDF = (x, y, z) => {
      const t = Math.max(0, f.y.hip - y);
      const [bx, bz] = base(y), g = growAt(y);
      const rx = bx * g, rz = bz * g;
      // Soft pleats around the hem.
      const wave = 0.015 * s * Math.sin(Math.atan2(x, z - f.hip.z) * 14) * Math.min(1, t / (1.5 * f.sy));
      let d = (Math.hypot(x / rx, (z - f.hip.z) / rz) - 1) * Math.min(rx, rz) - wave;
      d = Math.max(d, y - f.y.hip);
      d = smin(d, pelvis(x, y, z, 0.035 * s), 0.4 * s);
      return smax(smax(d, hem - y, 0.025), y - top, 0.02);
    };
    const band = 0.12 * f.sy;
    return {
      sdf,
      box: { min: [-(f.hip.rx * 2 + 0.6), hem - 0.05, f.hip.z - f.hip.rz * 2 - 0.4], max: [f.hip.rx * 2 + 0.6, top + 0.1, f.hip.z + f.hip.rz * 2 + 0.4] },
      cell: 0.028,
      region: (_x, y) => (y > top - band ? 1 : 0),
      colors: [p.lower.color, shade(p.lower.color, 0.8), "#f4f1ea"],
    };
  }

  const jeans = kind === "jeans";
  const shorts = kind === "shorts";
  // Straight-cut legs: the thigh's width carried down to a hem a little wider than the ankle.
  const loose = (jeans ? 0.05 : 0.08) * s;
  const hemR = (jeans ? 0.4 : 0.47) * s;
  const kneeR = (jeans ? 0.6 : 0.66) * s;
  const hem = shorts ? f.y.knee + 0.4 * (f.y.hip - f.y.knee) : f.y.ankle + 0.02 * f.sy;
  const leg = (ax: number, y: number, z: number) => {
    let d = capsule(ax, y, z, thigh.a[0], thigh.a[1], thigh.a[2], thigh.b[0], thigh.b[1], thigh.b[2], thigh.ra + loose, kneeR);
    d = smin(d, capsule(ax, y, z, shin.a[0], shin.a[1], shin.a[2], shin.b[0], shin.b[1] - 0.2 * f.sy, shin.b[2], kneeR, hemR), 0.2 * s);
    // Never tighter than the leg itself.
    return smin(d, f.legs(ax, y, z) - 0.04 * s, 0.1 * s);
  };
  const sdf: SDF = (x, y, z) => {
    if (y > top + 0.1) return y - top;
    const ax = Math.abs(x);
    let d = smin(pelvis(x, y, z, 0.035 * s), leg(ax, y, z), 0.3 * s);
    d = Math.max(d, y - top);
    return smax(d - fold(x, y, z), hem - y, 0.025);
  };
  const band = 0.13 * f.sy;
  const legX = thigh.b[0];
  return {
    sdf,
    box: { min: [-(legX + 1.4 * s + 0.5), hem - 0.06, f.hip.z - f.hip.rz - 0.8 * s], max: [legX + 1.4 * s + 0.5, top + 0.1, f.hip.z + f.hip.rz + 0.6 * s] },
    cell: 0.028,
    region: (x, y, z) => {
      if (y > top - band) return jeans ? 0 : 1;
      if (jeans) {
        const ax = Math.abs(x);
        // Gold stitching down the outer seams and around the front pockets.
        const seam = Math.abs(z - (thigh.a[2] + (shin.b[2] - thigh.a[2]) * Math.min(1, Math.max(0, (thigh.a[1] - y) / (thigh.a[1] - shin.b[1]))))) < 0.018 * s && ax > legX;
        const pocket = z > 0 && Math.abs(Math.hypot(ax - (legX + 0.5 * s), y - (top - band) ) - 0.55 * s) < 0.015 * s && y > top - band - 0.6 * s;
        return seam || pocket ? 2 : 0;
      }
      return 0;
    },
    // Trousers get a dark belt; jeans gold stitching.
    colors: [p.lower.color, jeans ? p.lower.color : "#2a1d16", STITCH],
  };
}

/** A pair of shoes, standing on the floor under the ankles. */
export function buildShoes(p: AvatarParams, rig: Rig): LowerShape | null {
  const f = rig.figure;
  if (!f || rig.bodyMode !== "full") return null;
  const kind = p.lower.shoes;
  // Stylized figures get big, friendly shoes.
  const S = Math.sqrt(f.sx * f.sy) * (rig.style === "real" ? 1 : 1.5);
  const floor = f.y.floor;
  const ax0 = f.shin.b[0], az0 = f.shin.b[2] - 0.38 * S;
  const L = 2.6 * S;
  const dress = kind === "dress", boots = kind === "boots";
  const sole = (dress ? 0.08 : 0.15) * S;
  const local = (x: number, y: number, z: number): [number, number, number] => [Math.abs(x) - ax0, y - floor, z - az0];
  const shoe = (u: number, v: number, w: number) => {
    // Sole: a rounded slab, narrower at the heel.
    const taper = 1 - 0.18 * Math.max(0, 1 - w / (L * 0.4));
    let d = roundBox(u / taper, v - sole * 0.5, w - L * 0.47, 0.4 * S, sole * 0.5, L * 0.52, Math.min(0.08 * S, sole * 0.45)) * taper;
    // Upper: heel cup, instep and toe box.
    const toeH = (dress ? 0.2 : 0.28) * S;
    let up = ellipsoid(u, v - 0.38 * S, w - 0.42 * S, 0.38 * S, 0.42 * S, 0.5 * S);
    up = smin(up, ellipsoid(u, v - sole - toeH * 0.45, w - L * 0.68, (dress ? 0.34 : 0.4) * S, toeH, L * (dress ? 0.36 : 0.33)), 0.25 * S);
    up = smin(up, capsule(u, v, w, 0, 0.55 * S, 0.5 * S, 0, sole + 0.2 * S, L * 0.62, 0.3 * S, 0.24 * S), 0.2 * S);
    if (boots) up = smin(up, capsule(u, v, w, 0, 0.5 * S, 0.42 * S, 0, 1.45 * S, 0.38 * S, 0.4 * S, 0.37 * S), 0.15 * S);
    up = Math.max(up, sole * 0.6 - v);
    // Collar opening for the ankle.
    up = smax(up, -capsule(u, v, w, 0, (boots ? 1.6 : 0.62) * S, 0.42 * S, 0, 2.4 * S, 0.42 * S, 0.27 * S), 0.04 * S);
    d = smin(d, up, 0.05 * S);
    // Dress shoes have a separate heel block.
    if (dress) d = Math.min(d, roundBox(u, v - 0.1 * S, w - 0.28 * S, 0.3 * S, 0.1 * S, 0.24 * S, 0.04 * S));
    return d;
  };
  const sdf: SDF = (x, y, z) => {
    const [u, v, w] = local(x, y, z);
    return shoe(u, v, w);
  };
  const soleColor = dress ? "#15110f" : boots ? "#2a1d16" : "#f4f1ea";
  return {
    sdf,
    box: { min: [-(ax0 + 0.7 * S), floor - 0.03, az0 - 0.7 * S], max: [ax0 + 0.7 * S, floor + (boots ? 1.9 : 1.1) * S, az0 + L + 0.3 * S] },
    cell: 0.022 * Math.max(1, S / 0.55),
    region: (x, y, z) => {
      const [u, v, w] = local(x, y, z);
      if (v < sole + 0.015 * S) return 1;
      // Laces across the instep of sneakers and boots.
      if (!dress && Math.abs(u) < 0.11 * S && w > L * 0.32 && w < L * 0.62 && v > sole + 0.3 * S && Math.sin((w / S) * 34) > 0) return 2;
      return 0;
    },
    colors: [p.lower.shoeColor, soleColor, kind === "sneakers" && p.lower.shoeColor === "#f4f1ea" ? "#d8d4cc" : "#f4f1ea"],
  };
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.min(255, Math.round(((n >> s) & 255) * f)).toString(16).padStart(2, "0");
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}
