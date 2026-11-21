/**
 * The heavy, pure half of building an avatar: fields -> meshes with vertex colors. No three.js or DOM, so it
 * runs in a Web Worker and the results transfer back as typed arrays.
 */

import type { AvatarParams } from "./params.ts";
import { buildRig, faceWindow, type AvatarStyle, type BodyMode } from "./head.ts";
import { polygonize, type Box, type RawMesh } from "./mesher.ts";
import { buildBrows, buildFacialHair, buildHair } from "./hair.ts";
import { headtie, necklace } from "./wardrobe/accessories.ts";
import { makeKit } from "./wardrobe/kit.ts";
import { buildOutfit } from "./outfit.ts";
import { buildBottoms, buildShoes, type LowerShape } from "./wardrobe/lower.ts";
import { noise3, type SDF } from "./sdf.ts";

export interface PartMesh extends RawMesh {
  colors?: Float32Array;
  uvs?: Float32Array;
}

export interface AvatarMeshes {
  style: AvatarStyle;
  /** "bust" or "full". */
  bodyMode: BodyMode;
  body: PartMesh;
  hair: (PartMesh & { print: boolean }) | null;
  facialHair: PartMesh | null;
  outfit: PartMesh;
  /** Sculpted brows (toon only; the soft style paints them). */
  brows: PartMesh | null;
  /** Gold necklace (metallic), if worn. */
  jewelry: PartMesh | null;
  /** Head tie (gele), if worn: print fabric that replaces the hair. */
  headwear: PartMesh | null;
  /** Trousers, jeans, shorts or skirt (full body only). */
  lower: PartMesh | null;
  /** Shoes (full body only). */
  shoes: PartMesh | null;
  /** Top of the hair (or head), for framing. */
  top: number;
  /** Bottom of the figure: where the bust is cut, or the floor. */
  bottom: number;
}

/** sRGB hex -> linear RGB, matching THREE.Color's conversion. */
export function linearRGB(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => {
    const v = c / 255;
    return v < 0.04045 ? v * 0.0773993808 : Math.pow(v * 0.9478672986 + 0.0521327014, 2.4);
  };
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
}

/** Average each vertex color with its neighbors so hard region boundaries don't zigzag along the grid. */
function smoothColors(indices: Uint32Array, colors: Float32Array, iterations: number) {
  const n = colors.length / 3;
  const sum = new Float32Array(colors.length);
  const cnt = new Uint16Array(n);
  for (let it = 0; it < iterations; it++) {
    sum.set(colors);
    cnt.fill(1);
    for (let t = 0; t < indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = indices[t + e]!, b = indices[t + ((e + 1) % 3)]!;
        sum[a * 3] += colors[b * 3]!; sum[a * 3 + 1] += colors[b * 3 + 1]!; sum[a * 3 + 2] += colors[b * 3 + 2]!;
        sum[b * 3] += colors[a * 3]!; sum[b * 3 + 1] += colors[a * 3 + 1]!; sum[b * 3 + 2] += colors[a * 3 + 2]!;
        cnt[a]!++; cnt[b]!++;
      }
    }
    for (let i = 0; i < n; i++) {
      colors[i * 3] = sum[i * 3]! / cnt[i]!; colors[i * 3 + 1] = sum[i * 3 + 1]! / cnt[i]!; colors[i * 3 + 2] = sum[i * 3 + 2]! / cnt[i]!;
    }
  }
}

/**
 * Ambient occlusion baked per vertex from the distance fields: step out along the normal and see how close the
 * rest of the avatar is. Creases (under hair, inside collars, around the nose) come out darker, which gives the
 * soft, rich shading of an offline render at no runtime cost. Returns a 0..1 multiplier per vertex.
 */
function bakeAO(m: RawMesh, scene: SDF, reach = 1, floor = 0.42, stride = 1): Float32Array {
  const n = m.positions.length / 3;
  const ao = new Float32Array(n);
  const steps = [0.03, 0.07, 0.12, 0.19, 0.28].map((h) => h * reach);
  for (let i = 0; i < n; i += stride) {
    const px = m.positions[i * 3]!, py = m.positions[i * 3 + 1]!, pz = m.positions[i * 3 + 2]!;
    const nx = m.normals[i * 3]!, ny = m.normals[i * 3 + 1]!, nz = m.normals[i * 3 + 2]!;
    let occ = 0, weight = 1;
    for (const h of steps) {
      occ += Math.max(0, h - scene(px + nx * h, py + ny * h, pz + nz * h)) * weight;
      weight *= 0.72;
    }
    const v = Math.min(1, Math.max(0, 1 - (2.6 / reach) * occ));
    ao[i] = floor + (1 - floor) * v * v * (3 - 2 * v);
  }
  if (stride > 1) fillFromNeighbors(m.indices, ao, stride);
  return ao;
}

/** Fill the vertices that weren't probed (index % stride != 0) with the average of their probed neighbors. */
function fillFromNeighbors(indices: Uint32Array, ao: Float32Array, stride: number) {
  const n = ao.length;
  const known = new Uint8Array(n);
  for (let i = 0; i < n; i += stride) known[i] = 1;
  const sum = new Float32Array(n), cnt = new Uint16Array(n);
  for (let pass = 0; pass < 6; pass++) {
    sum.fill(0);
    cnt.fill(0);
    for (let t = 0; t < indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = indices[t + e]!, b = indices[t + ((e + 1) % 3)]!;
        if (known[b] && !known[a]) { sum[a] += ao[b]!; cnt[a]!++; }
        if (known[a] && !known[b]) { sum[b] += ao[a]!; cnt[b]!++; }
      }
    }
    let missing = 0;
    for (let i = 0; i < n; i++) {
      if (known[i]) continue;
      if (cnt[i]) { ao[i] = sum[i]! / cnt[i]!; known[i] = 2; } else missing++;
    }
    for (let i = 0; i < n; i++) if (known[i] === 2) known[i] = 1;
    if (!missing) break;
  }
  for (let i = 0; i < n; i++) if (!known[i]) ao[i] = 1;
}

/** Multiply vertex colors (or plain white) by baked occlusion. */
function shadeAO(colors: Float32Array | undefined, ao: Float32Array): Float32Array {
  const out = colors ?? new Float32Array(ao.length * 3).fill(1);
  for (let i = 0; i < ao.length; i++) {
    out[i * 3]! *= ao[i]!; out[i * 3 + 1]! *= ao[i]!; out[i * 3 + 2]! *= ao[i]!;
  }
  return out;
}

/** Front-planar UVs for the painted face; back-facing vertices sample the plain skin border. */
function faceUVs(m: RawMesh, style: AvatarStyle, figure: boolean): Float32Array {
  const W = faceWindow(style);
  const n = m.positions.length / 3;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = m.positions[i * 3]!, y = m.positions[i * 3 + 1]!, z = m.positions[i * 3 + 2]!;
    const u = (x - W.x0) / (W.x1 - W.x0);
    // On figures, everything below the face window (neck, body, limbs) samples the plain skin border.
    const outside = figure && (y < W.y0 || Math.abs(x) > 1);
    uv[i * 2] = z > -0.1 && !outside ? u : x > 0 ? 0.999 : 0.001;
    uv[i * 2 + 1] = figure ? Math.max(0.001, (y - W.y0) / (W.y1 - W.y0)) : (y - W.y0) / (W.y1 - W.y0);
  }
  return uv;
}

/** Vertex colors from a part's region palette. */
function regionColors(raw: RawMesh, shape: Pick<LowerShape, "region" | "colors">, smooth = 2): Float32Array {
  const palette = shape.colors.map(linearRGB);
  const colors = new Float32Array(raw.positions.length);
  for (let i = 0; i < colors.length; i += 3) colors.set(palette[shape.region(raw.positions[i]!, raw.positions[i + 1]!, raw.positions[i + 2]!)]!, i);
  smoothColors(raw.indices, colors, smooth);
  return colors;
}

export function meshAvatar(p: AvatarParams, quality = 1, style: AvatarStyle = "soft", bodyMode: BodyMode = "bust"): AvatarMeshes {
  const rig = buildRig(p, style, bodyMode);
  const toon = style === "toon";
  const real = style === "real";
  // Bigger figures mesh on a coarser grid; at full-body framing the head is small, so detail holds up.
  const span = rig.bodyBox.max[1] - rig.bodyBox.min[1];
  const scale = rig.figure ? Math.max(1, Math.pow(span / 4.2, 0.4)) : 1;

  const bodyRaw = polygonize(rig.body, rig.bodyBox, (0.028 * scale) / quality);
  const body: PartMesh = { ...bodyRaw, uvs: faceUVs(bodyRaw, style, !!rig.figure) };

  let top = 1.2;
  let hair: AvatarMeshes["hair"] = null;
  // A head tie covers the hair completely.
  const hairShape = p.accessory === "headtie" ? null : buildHair(p, rig);
  if (hairShape) {
    const raw = polygonize(hairShape.sdf, hairShape.box, hairShape.cell / quality);
    const n = raw.positions.length / 3;
    const colors = new Float32Array(n * 3);
    const base = linearRGB(p.hair.color);
    const print = p.hair.pattern.map(linearRGB);
    const cz = rig.skullCenter[2];
    for (let i = 0; i < n; i++) {
      const x = raw.positions[i * 3]!, y = raw.positions[i * 3 + 1]!, z = raw.positions[i * 3 + 2]!;
      top = Math.max(top, y);
      let c = base, v: number;
      if (hairShape.print) {
        const a = Math.atan2(x, z - cz);
        c = print[Math.floor(y * 6 + 0.6 * Math.abs(Math.sin(a * 7)) + 100) % 4]!;
        v = Math.sin(a * 24) * Math.sin(y * 40) > 0.6 ? 1.25 : 1;
      } else {
        // Darker toward the scalp, lighter on the outer clumps.
        const depth = Math.min(1, Math.max(0, rig.skull(x, y, z) / 0.35));
        // Toon hair is cleaner: the sculpted grooves carry the detail, not color noise.
        if (toon) v = (0.82 + 0.18 * depth) * (0.97 + 0.06 * noise3(x * 2, y * 2, z * 2));
        else if (real) {
          // Realistic hair: fine light and dark streaks running along the strands.
          const a = Math.atan2(x, z - cz);
          const streak = 0.5 + 0.5 * Math.sin(a * 120 + 4 * noise3(x * 2.5, y * 2.5, z * 2.5) + 2 * noise3(x * 9, y * 3, z * 9));
          v = (0.7 + 0.3 * depth) * (0.84 + 0.3 * streak * streak);
        } else v = (0.78 + 0.22 * depth) * (0.92 + 0.16 * noise3(x * 3, y * 3, z * 3));
      }
      colors[i * 3] = c[0] * v; colors[i * 3 + 1] = c[1] * v; colors[i * 3 + 2] = c[2] * v;
    }
    if (hairShape.print) smoothColors(raw.indices, colors, 1);
    hair = { ...raw, colors, print: !!hairShape.print };
  }

  let facialHair: PartMesh | null = null;
  const beardShape = buildFacialHair(p, rig);
  if (beardShape) {
    const raw = polygonize(beardShape.sdf, beardShape.box, beardShape.cell / quality);
    const base = linearRGB(p.brows.color);
    const n = raw.positions.length / 3;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = 0.85 + 0.2 * noise3(raw.positions[i * 3]! * 9, raw.positions[i * 3 + 1]! * 9, raw.positions[i * 3 + 2]! * 9);
      colors[i * 3] = base[0] * v; colors[i * 3 + 1] = base[1] * v; colors[i * 3 + 2] = base[2] * v;
    }
    facialHair = { ...raw, colors };
  }

  const outfitShape = buildOutfit(p, rig);
  const outfitRaw = polygonize(outfitShape.sdf, outfitShape.box, (outfitShape.cell * scale) / quality);
  const palette = [linearRGB(outfitShape.main ?? p.outfit.color), linearRGB(p.outfit.accent), linearRGB("#f4f1ea"), ...(outfitShape.extra ?? []).map(linearRGB)];
  const n = outfitRaw.positions.length / 3;
  const outfitColors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = palette[outfitShape.region(outfitRaw.positions[i * 3]!, outfitRaw.positions[i * 3 + 1]!, outfitRaw.positions[i * 3 + 2]!)]!;
    outfitColors[i * 3] = c[0]; outfitColors[i * 3 + 1] = c[1]; outfitColors[i * 3 + 2] = c[2];
  }
  smoothColors(outfitRaw.indices, outfitColors, 2);

  let brows: PartMesh | null = null;
  const outfit: PartMesh = { ...outfitRaw, colors: outfitColors };

  let jewelry: PartMesh | null = null;
  if (p.accessory === "necklace") {
    const shape = necklace(makeKit(p, rig), outfitShape.sdf);
    jewelry = polygonize(shape.sdf, shape.box, (shape.cell * Math.min(scale, 1.4)) / quality);
  }
  let headwear: PartMesh | null = null;
  if (p.accessory === "headtie") {
    const shape = headtie(p, rig);
    const raw = polygonize(shape.sdf, shape.box, shape.cell / quality);
    const print = p.hair.pattern.map(linearRGB);
    const cz = rig.skullCenter[2];
    const colors = new Float32Array(raw.positions.length);
    for (let i = 0; i < colors.length; i += 3) {
      const x = raw.positions[i]!, y = raw.positions[i + 1]!, z = raw.positions[i + 2]!;
      top = Math.max(top, y);
      const a = Math.atan2(x, z - cz);
      colors.set(print[Math.floor(y * 5 + 0.8 * Math.abs(Math.sin(a * 5)) + 100) % 4]!, i);
    }
    smoothColors(raw.indices, colors, 1);
    headwear = { ...raw, colors };
  }
  let lower: PartMesh | null = null, shoes: PartMesh | null = null;
  const lowerShape = buildBottoms(p, rig), shoeShape = buildShoes(p, rig);
  if (lowerShape) {
    const raw = polygonize(lowerShape.sdf, lowerShape.box, (lowerShape.cell * scale) / quality);
    lower = { ...raw, colors: regionColors(raw, lowerShape) };
  }
  if (shoeShape) {
    const raw = polygonize(shoeShape.sdf, shoeShape.box, shoeShape.cell / quality);
    shoes = { ...raw, colors: regionColors(raw, shoeShape, 1) };
  }

  if (toon) {
    const shape = buildBrows(p, rig);
    const raw = polygonize(shape.sdf, shape.box, shape.cell / quality);
    const base = linearRGB(p.brows.color);
    const colors = new Float32Array(raw.positions.length);
    for (let i = 0; i < colors.length; i += 3) colors.set(base, i);
    brows = { ...raw, colors };
  }

  if (toon || real) {
    // Bake contact shadows across every part, so hair shades the forehead and collars shade the neck.
    const parts: [SDF, Box][] = [[rig.body, rig.bodyBox], [outfitShape.sdf, outfitShape.box]];
    if (hairShape) parts.push([hairShape.sdf, hairShape.box]);
    if (beardShape) parts.push([beardShape.sdf, beardShape.box]);
    if (lowerShape) parts.push([lowerShape.sdf, lowerShape.box]);
    if (shoeShape) parts.push([shoeShape.sdf, shoeShape.box]);
    // Skipping far parts is a figure-only speedup; toon busts evaluate every part, exactly as they always have.
    const cull = !!rig.figure;
    const scene: SDF = (x, y, z) => {
      let d = Infinity;
      for (const [f, b] of parts) {
        // A part whose bounding box is already farther than the nearest surface can't be nearer.
        const bx = Math.max(b.min[0] - x, 0, x - b.max[0]), by = Math.max(b.min[1] - y, 0, y - b.max[1]), bz = Math.max(b.min[2] - z, 0, z - b.max[2]);
        if (cull && bx * bx + by * by + bz * bz >= d * d) continue;
        d = Math.min(d, f(x, y, z));
      }
      return d;
    };
    // Realistic occlusion reaches further on bigger figures, and is a touch subtler.
    const reach = real ? Math.min(scale, 1.6) : 1;
    // Toon busts probe every vertex (as they always have); figures probe every third and fill in the rest.
    const stride = rig.figure ? 3 : 1;
    for (const part of [body, hair, facialHair, outfit, headwear, lower, shoes]) if (part) part.colors = shadeAO(part.colors, bakeAO(part, scene, reach, real ? 0.4 : 0.42, stride));
  }

  return { style, bodyMode, body, hair, facialHair, outfit, brows, jewelry, headwear, lower, shoes, top, bottom: rig.cut };
}

/** Every typed array in the result, for zero-copy postMessage. */
export function transferables(m: AvatarMeshes): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const part of [m.body, m.hair, m.facialHair, m.outfit, m.brows, m.jewelry, m.headwear, m.lower, m.shoes]) {
    if (!part) continue;
    for (const a of [part.positions, part.normals, part.indices, part.colors, part.uvs]) if (a) out.push(a.buffer as ArrayBuffer);
  }
  return out;
}
