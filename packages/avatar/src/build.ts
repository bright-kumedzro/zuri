/** Assemble an avatar: params -> rig -> meshed fields + eyes + accessories -> THREE.Group. */

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { AvatarParams, Expression } from "./params.ts";
import { BODY_BOTTOM, buildRig, type AvatarStyle, type BodyMode, type Rig } from "./head.ts";
import { makeCanvas, paintFace, shade } from "./face.ts";
import { meshAvatar, type AvatarMeshes, type PartMesh } from "./mesh.ts";
import { Random } from "@zuri/core/random";

export interface BuildOptions {
  /** Grid resolution multiplier. 1 = default quality; 0.75 is faster for thumbnails. */
  quality?: number;
  /** "soft" (default, Memoji-like), "toon" (animated-film look) or "real" (realistic). The same seed is the same person in each. */
  style?: AvatarStyle;
  /** "bust" (default) is head and shoulders; "full" is the whole figure, standing, in trousers or a skirt and shoes. */
  body?: BodyMode;
}

const linear = (hex: string) => new THREE.Color(hex);

function geometry(m: PartMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
  if (m.colors) g.setAttribute("color", new THREE.BufferAttribute(m.colors, 3));
  if (m.uvs) g.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * Realistic skin: light wraps past the terminator with a warm, reddish falloff (red scatters furthest through
 * skin), which softens shading the way subsurface scattering does. Patched into three's physical lighting.
 */
const WRAPPED_DIFFUSE = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
  "reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );",
  `float zuriNL = dot( geometryNormal, directLight.direction );
	vec3 zuriWrap = vec3( 0.3, 0.12, 0.08 );
	vec3 zuriScatter = saturate( ( vec3( zuriNL ) + zuriWrap ) / ( 1.0 + zuriWrap ) );
	zuriScatter *= zuriScatter * ( 3.0 - 2.0 * zuriScatter ) * 0.35 + 0.65 * zuriScatter;
	reflectedLight.directDiffuse += zuriScatter * directLight.color * BRDF_Lambert( material.diffuseColor );`,
);

function scatter(m: THREE.MeshPhysicalMaterial) {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_physical_pars_fragment>", WRAPPED_DIFFUSE);
  };
  m.customProgramCacheKey = () => "zuri-skin";
}

let pores: THREE.Texture | null = null;
/** Fine, tiling skin-pore relief for realistic faces (shared; bumpMap repeats it across the face). */
function poreTexture(): THREE.Texture {
  if (pores) return pores;
  const N = 256;
  const c = makeCanvas(N, N);
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, N, N);
  const rng = new Random("zuri/pores");
  for (let i = 0; i < 2200; i++) {
    const x = rng.next() * N, y = rng.next() * N, r = 0.6 + rng.next() * 1.3;
    ctx.fillStyle = `rgba(0,0,0,${0.12 + rng.next() * 0.22})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 900; i++) {
    const x = rng.next() * N, y = rng.next() * N;
    ctx.fillStyle = `rgba(255,255,255,${0.05 + rng.next() * 0.1})`;
    ctx.fillRect(x, y, 2, 2);
  }
  const t = new THREE.CanvasTexture(c as HTMLCanvasElement);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(9, 9);
  return (pores = t);
}

function skinMaterial(p: AvatarParams, style: AvatarStyle, map?: THREE.Texture): THREE.MeshPhysicalMaterial {
  const toon = style === "toon";
  if (style === "real") {
    const m = new THREE.MeshPhysicalMaterial({
      map: map ?? null,
      color: map ? 0xffffff : linear(p.skin),
      roughness: 0.46,
      specularIntensity: 0.5,
      specularColor: new THREE.Color(1, 0.96, 0.94),
      bumpMap: map ? poreTexture() : null,
      bumpScale: 0.35,
      // A faint sheen at grazing angles, like peach fuzz.
      sheen: 0.35,
      sheenRoughness: 0.55,
      sheenColor: linear(p.skin).lerp(new THREE.Color(1, 0.78, 0.7), 0.4),
    });
    scatter(m);
    return m;
  }
  return new THREE.MeshPhysicalMaterial({
    map: map ?? null,
    color: map ? 0xffffff : linear(p.skin),
    // Toon skin is smooth with a soft gloss, like a rendered animated-film character.
    roughness: toon ? 0.42 : 0.55,
    specularIntensity: toon ? 0.45 : 0.35,
    clearcoat: toon ? 0.22 : 0,
    clearcoatRoughness: 0.45,
    // Toon: a warm, reddish sheen at grazing angles fakes light passing through skin (ears, nose, cheeks).
    sheen: toon ? 0.7 : 0.5,
    sheenRoughness: toon ? 0.38 : 0.5,
    sheenColor: toon ? linear(p.skin).lerp(new THREE.Color(1, 0.42, 0.32), 0.55) : linear(p.skin).lerp(new THREE.Color(1, 0.85, 0.8), 0.35),
  });
}

function eyeTexture(color: string, style: AvatarStyle): THREE.Texture {
  if (style === "real") return realEyeTexture(color);
  const toon = style === "toon";
  const W = 64, H = 512;
  // Bands in degrees from the front of the eyeball. Toon eyes get a bigger iris and pupil.
  const [pupil, irisStart, iris, ringA, ringB] = toon ? [21, 22, 52, 48, 56] : [18, 19, 45, 41, 49];
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  const deg = (d: number) => (d / 180) * H;
  const sclera = ctx.createLinearGradient(0, 0, 0, H);
  sclera.addColorStop(0, "#fbf8f4");
  sclera.addColorStop(0.5, "#efe6e0");
  sclera.addColorStop(1, "#d9cbc4");
  ctx.fillStyle = sclera;
  ctx.fillRect(0, 0, W, H);
  const irisFill = ctx.createLinearGradient(0, 0, 0, deg(iris));
  irisFill.addColorStop(0, shade(color, 0.7));
  irisFill.addColorStop(0.45, shade(color, toon ? 1.4 : 1.25));
  irisFill.addColorStop(0.8, color);
  irisFill.addColorStop(1, shade(color, 0.45));
  ctx.fillStyle = irisFill;
  ctx.fillRect(0, 0, W, deg(iris));
  // Radial streaks.
  for (let i = 0; i < W; i += 2) {
    ctx.fillStyle = shade(color, i % 6 === 0 ? 1.5 : 0.75, toon ? 0.2 : 0.35);
    ctx.fillRect(i, deg(irisStart), 1, deg(iris - irisStart - 4));
  }
  ctx.fillStyle = "#0b0807";
  ctx.fillRect(0, 0, W, deg(pupil));
  // Soft limbal ring.
  const ring = ctx.createLinearGradient(0, deg(ringA), 0, deg(ringB));
  ring.addColorStop(0, shade(color, 0.35, 0.9));
  ring.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = ring;
  ctx.fillRect(0, deg(ringA), W, deg(ringB - ringA));
  const t = new THREE.CanvasTexture(c as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * A realistic eye: the iris covers about 29 degrees of the eyeball (11.7 mm on a 24 mm eye), with radial fibers,
 * a lighter collarette around the pupil, a dark limbal ring, and a sclera that warms toward the corners.
 */
function realEyeTexture(color: string): THREE.Texture {
  const W = 256, H = 1024;
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  const deg = (d: number) => (d / 180) * H;
  const sclera = ctx.createLinearGradient(0, 0, 0, H);
  sclera.addColorStop(0, "#ebe3dc");
  sclera.addColorStop(0.22, "#e2d6ce");
  sclera.addColorStop(0.5, "#d4bfb6");
  sclera.addColorStop(1, "#b8988f");
  ctx.fillStyle = sclera;
  ctx.fillRect(0, 0, W, H);
  // Faint vessels toward the back.
  const rng = new Random(`eye/${color}`);
  ctx.strokeStyle = "rgba(190,70,70,0.18)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 26; i++) {
    let x = rng.next() * W, y = deg(70 + rng.next() * 60);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += (rng.next() - 0.5) * 18;
      y -= 10 + rng.next() * 18;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const irisEnd = 29, pupil = 9.5;
  const iris = ctx.createLinearGradient(0, 0, 0, deg(irisEnd));
  iris.addColorStop(0, shade(color, 1.35));
  iris.addColorStop(0.45, shade(color, 1.1));
  iris.addColorStop(0.8, shade(color, 0.85));
  iris.addColorStop(1, shade(color, 0.5));
  ctx.fillStyle = iris;
  ctx.fillRect(0, 0, W, deg(irisEnd));
  // Radial fibers: thin light and dark streaks across the iris.
  for (let i = 0; i < W; i++) {
    const v = rng.next();
    ctx.fillStyle = v > 0.5 ? shade(color, 1.6, 0.28 * (v - 0.5) * 2) : shade(color, 0.45, 0.35 * (0.5 - v) * 2);
    const start = deg(pupil + rng.next() * 3), end = deg(irisEnd - 1 - rng.next() * 4);
    ctx.fillRect(i, start, 1, end - start);
  }
  // Collarette: a lighter, ragged ring partway out.
  for (let i = 0; i < W; i += 2) {
    ctx.fillStyle = shade(color, 1.7, 0.35);
    ctx.fillRect(i, deg(13 + Math.sin(i * 0.37) * 1.2), 2, deg(1.4));
  }
  // Limbal ring.
  const ring = ctx.createLinearGradient(0, deg(irisEnd - 4), 0, deg(irisEnd + 1.5));
  ring.addColorStop(0, "rgba(10,8,6,0)");
  ring.addColorStop(0.6, "rgba(10,8,6,0.75)");
  ring.addColorStop(1, "rgba(10,8,6,0)");
  ctx.fillStyle = ring;
  ctx.fillRect(0, deg(irisEnd - 4), W, deg(5.5));
  const pg = ctx.createLinearGradient(0, 0, 0, deg(pupil + 1));
  pg.addColorStop(0, "#050404");
  pg.addColorStop(0.85, "#070605");
  pg.addColorStop(1, "rgba(7,6,5,0)");
  ctx.fillStyle = pg;
  ctx.fillRect(0, 0, W, deg(pupil + 1));
  const t = new THREE.CanvasTexture(c as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Individual lashes fanning out of the upper lid edge, curling up at the tips. */
function lashStrands(r: number, long: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const N = long ? 46 : 34;
  const R = r * 1.035;
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    const a = -1.2 + 2.4 * f;
    // Longer toward the outer corner (+x after mirroring), short at the inner corner, with a little jitter.
    const jitter = 0.85 + 0.3 * (0.5 + 0.5 * Math.sin(i * 12.9898));
    const len = r * (long ? 0.36 : 0.24) * (0.6 + 0.55 * Math.pow(f, 1.2)) * jitter;
    const base = new THREE.Vector3(Math.sin(a) * R, -r * 0.01, Math.cos(a) * R);
    const outDir = base.clone().setY(0).normalize();
    // Out of the lid edge first, then curling upward.
    const pts = [0, 0.35, 0.7, 1].map((t) => base.clone().addScaledVector(outDir, len * t).add(new THREE.Vector3(0, len * (0.05 * t + 0.55 * t * t), 0)));
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 4, r * (long ? 0.02 : 0.016), 3, false));
  }
  const merged = mergeGeometries(parts)!;
  for (const g of parts) g.dispose();
  return merged;
}

const LIDS: Record<Expression, [number, number]> = {
  neutral: [1.1, 2.3],
  smile: [1.13, 2.16],
  grin: [1.16, 2.08],
  laugh: [1.6, 1.68],
  surprised: [0.86, 2.48],
  wink: [1.16, 2.08],
  smirk: [1.2, 2.25],
};
const CLOSED: [number, number] = [1.62, 1.66];

function buildEye(p: AvatarParams, rig: Rig, side: 1 | -1, eyeMat: THREE.Material, lidMat: THREE.Material) {
  const { r } = rig.eye;
  const group = new THREE.Group();
  group.name = side > 0 ? "eye.r" : "eye.l";
  group.position.set(side * rig.eye.x, rig.eye.y, rig.eye.z);
  group.scale.x = side;
  group.rotation.z = side * p.eyes.tilt;

  const ballGeo = new THREE.SphereGeometry(r, 48, 32);
  ballGeo.rotateX(Math.PI / 2);
  const ball = new THREE.Mesh(ballGeo, eyeMat);
  // Look slightly toward the viewer's center.
  ball.rotation.y = -0.06;
  group.add(ball);

  const toon = rig.style === "toon";
  const real = rig.style === "real";
  // Realistic eyes reflect the environment through their clearcoat; just one small window highlight.
  const catchlights = real
    ? ([[new THREE.Vector3(-0.3, 0.38, 0.88), 0.07]] as const)
    : ([[new THREE.Vector3(-0.38, 0.42, 0.82), toon ? 0.2 : 0.14], [new THREE.Vector3(0.3, -0.3, 0.9), toon ? 0.09 : 0.06]] as const);
  for (const [dir, size] of catchlights) {
    const spot = new THREE.Mesh(
      new THREE.CircleGeometry(r * size, 20),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, toneMapped: false }),
    );
    const n = dir.clone().normalize();
    spot.position.copy(n.clone().multiplyScalar(r * 1.004));
    spot.lookAt(n.clone().multiplyScalar(2 * r));
    group.add(spot);
  }

  // Realistic lids are thinner.
  const lid = real ? 1.035 : 1.06;
  const upper = new THREE.Mesh(new THREE.SphereGeometry(r * lid, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2), lidMat);
  const lower = new THREE.Mesh(new THREE.SphereGeometry(r * (lid - 0.01), 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), lidMat);
  upper.name = "lid.upper";
  lower.name = "lid.lower";

  // Lash line along the upper lid edge, with a small flick for lashes.
  const pts: THREE.Vector3[] = [];
  const R = r * 1.075;
  for (let i = 0; i <= 24; i++) {
    const a = -1.45 + (2.9 * i) / 24;
    pts.push(new THREE.Vector3(Math.sin(a) * R, 0, Math.cos(a) * R));
  }
  if (p.eyes.lashes) {
    const end = pts[pts.length - 1]!;
    // A small winged flick at the outer corner.
    pts.push(end.clone().add(new THREE.Vector3(r * 0.3, r * 0.2, -r * 0.08)));
  }
  const lashMat = new THREE.MeshStandardMaterial({ color: 0x15100e, roughness: 0.5 });
  if (real) {
    // A thin lash line, then individual lashes.
    upper.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(0, 25)), 48, r * 0.03, 6, false), lashMat));
    upper.add(new THREE.Mesh(lashStrands(r, p.eyes.lashes), lashMat));
  } else {
    upper.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, p.eyes.lashes ? r * 0.1 : r * 0.045, 8, false), lashMat));
  }
  group.add(upper, lower);

  const closed = p.expression === "wink" && side < 0;
  const [u0, l0] = closed ? CLOSED : LIDS[p.expression];
  const o = closed ? 0 : p.eyes.openness ?? 0;
  // Realistic lids cover the top of the iris and sit closer to the bottom of it.
  const lu = real && !closed ? 0.2 : 0, ll = real && !closed ? -0.12 : 0;
  const u = u0 - 0.13 * o + lu, l = l0 + 0.06 * o + ll;
  const setLids = (blink: number) => {
    const uu = u + (CLOSED[0] - u) * blink;
    const ll = l + (CLOSED[1] - l) * blink;
    upper.rotation.x = uu - Math.PI / 2;
    lower.rotation.x = ll - Math.PI / 2;
  };
  setLids(0);
  return { group, setLids };
}

function buildGlasses(p: AvatarParams, rig: Rig): THREE.Group {
  const g = new THREE.Group();
  g.name = "glasses";
  const frameMat = new THREE.MeshPhysicalMaterial({
    color: linear(p.glassesColor),
    roughness: 0.3,
    metalness: p.glassesColor === "#c9a24d" ? 1 : 0,
    clearcoat: 0.6,
  });
  const lensMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, roughness: 0.05, depthWrite: false });
  const zf = rig.eye.z + rig.eye.r * 1.06 + 0.075;
  const hw = p.glasses === "round" ? 0.235 : 0.26, hh = p.glasses === "round" ? 0.235 : 0.19;
  const tube = 0.02;
  for (const s of [-1, 1]) {
    const cx = s * (rig.eye.x + 0.01), cy = rig.eye.y;
    const shape = new THREE.Shape();
    if (p.glasses === "round") shape.absarc(0, 0, hw, 0, Math.PI * 2, false);
    else {
      const rr = 0.08;
      shape.moveTo(-hw + rr, -hh);
      shape.lineTo(hw - rr, -hh);
      shape.quadraticCurveTo(hw, -hh, hw, -hh + rr);
      shape.lineTo(hw, hh - rr);
      shape.quadraticCurveTo(hw, hh, hw - rr, hh);
      shape.lineTo(-hw + rr, hh);
      shape.quadraticCurveTo(-hw, hh, -hw, hh - rr);
      shape.lineTo(-hw, -hh + rr);
      shape.quadraticCurveTo(-hw, -hh, -hw + rr, -hh);
    }
    const pts = shape.getSpacedPoints(64).map((v) => new THREE.Vector3(cx + v.x, cy + v.y, zf));
    const frame = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, tube, 8, true), frameMat);
    const lens = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), lensMat);
    lens.position.set(cx, cy, zf);
    // Temple arm back to the ear.
    const arm = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(cx + s * hw, cy + 0.05, zf),
          new THREE.Vector3(s * (rig.ear.x + 0.02), cy + 0.08, zf - 0.35),
          new THREE.Vector3(s * (rig.ear.x + 0.04), rig.ear.y + rig.ear.h * 0.6, rig.ear.z),
        ]),
        24, tube * 0.8, 6, false,
      ),
      frameMat,
    );
    g.add(frame, lens, arm);
  }
  const bridge = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-(rig.eye.x - hw + 0.01), rig.eye.y + 0.04, zf),
        new THREE.Vector3(0, rig.eye.y + 0.08, zf + 0.02),
        new THREE.Vector3(rig.eye.x - hw + 0.01, rig.eye.y + 0.04, zf),
      ]),
      16, tube * 0.8, 6, false,
    ),
    frameMat,
  );
  g.add(bridge);
  return g;
}

function buildEarrings(p: AvatarParams, rig: Rig): THREE.Group {
  const g = new THREE.Group();
  g.name = "earrings";
  const gold = new THREE.MeshPhysicalMaterial({ color: 0xe0b85c, metalness: 1, roughness: 0.22 });
  for (const s of [-1, 1]) {
    const x = s * (rig.ear.x + 0.035), y = rig.ear.y - rig.ear.h * 0.82, z = rig.ear.z + 0.05;
    if (p.earrings === "studs") {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), gold);
      m.position.set(x, y, z);
      g.add(m);
    } else {
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.013, 10, 40), gold);
      m.position.set(x + s * 0.01, y - 0.075, z);
      m.rotation.y = Math.PI / 2;
      g.add(m);
    }
  }
  return g;
}

export interface Avatar extends THREE.Group {
  userData: {
    params: AvatarParams;
    /** Advance idle animation (blinks, sway). `t` in seconds. */
    tick: (t: number) => void;
    /** Top of the hair, for framing. */
    top: number;
    /** Bottom of the figure (the floor, on full bodies). */
    bottom: number;
    /** Where a head-and-shoulders crop ends, and where a head crop ends. */
    bustBottom: number;
    headBottom: number;
    /** Half-width of the figure, for framing full bodies. */
    halfWidth: number;
    style: AvatarStyle;
    body: BodyMode;
  };
}

export function buildAvatar(p: AvatarParams, options: BuildOptions = {}): Avatar {
  return assembleAvatar(p, meshAvatar(p, options.quality ?? 1, options.style ?? "soft", options.body ?? "bust"));
}

let blob: THREE.Texture | null = null;
/** A soft round shadow for under the feet. */
function contactShadow(): THREE.Texture {
  if (blob) return blob;
  const N = 128;
  const c = makeCanvas(N, N);
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  g.addColorStop(0, "rgba(0,0,0,0.42)");
  g.addColorStop(0.45, "rgba(0,0,0,0.2)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  return (blob = new THREE.CanvasTexture(c as HTMLCanvasElement));
}

/** Cheap half of building: wrap precomputed meshes (possibly from a worker) with materials, eyes and accessories. */
export function assembleAvatar(p: AvatarParams, data: AvatarMeshes): Avatar {
  const style = data.style ?? "soft";
  const toon = style === "toon";
  const real = style === "real";
  const bodyMode = data.bodyMode ?? "bust";
  const rig = buildRig(p, style, bodyMode);
  const group = new THREE.Group() as Avatar;
  group.name = `zuri:${p.seed}`;
  const meshes: THREE.Mesh[] = [];

  const faceTex = new THREE.CanvasTexture(paintFace(p, rig) as HTMLCanvasElement);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  faceTex.anisotropy = 4;
  const skin = skinMaterial(p, style, faceTex);
  // Toon and realistic bodies carry baked occlusion as vertex colors, multiplied over the painted face.
  skin.vertexColors = !!data.body.colors;
  const body = new THREE.Mesh(geometry(data.body), skin);
  body.name = "skin";
  meshes.push(body);

  const eyeMat = new THREE.MeshPhysicalMaterial({ map: eyeTexture(p.eyes.color, style), roughness: real ? 0.3 : 0.18, clearcoat: 1, clearcoatRoughness: real ? 0.02 : 0.04 });
  const lidMat = skinMaterial(p, style);
  // Toon and realistic faces are darkened by baked occlusion around the eyes; match the lids so they don't ring the eyes.
  if (toon) lidMat.color.multiplyScalar(0.84);
  if (real) lidMat.color.multiplyScalar(0.8);
  const eyes = ([1, -1] as const).map((s) => buildEye(p, rig, s, eyeMat, lidMat));
  for (const e of eyes) group.add(e.group);

  if (data.hair) {
    const base = linear(p.hair.color);
    const print = data.hair.print;
    const m = new THREE.Mesh(
      geometry(data.hair),
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        // Toon hair is glossy, so the sculpted grooves catch the light.
        roughness: print ? 0.75 : toon ? 0.34 : real ? 0.42 : 0.5,
        sheen: print ? 0.3 : real ? 0.8 : 0.5,
        sheenRoughness: real ? 0.32 : 0.45,
        sheenColor: print ? new THREE.Color(0xffffff) : base.clone().lerp(new THREE.Color(1, 1, 1), real ? 0.5 : 0.35),
        specularIntensity: toon ? 0.5 : real ? 0.55 : 0.3,
        clearcoat: toon && !print ? 0.5 : 0,
        clearcoatRoughness: 0.3,
      }),
    );
    m.name = "hair";
    meshes.push(m);
  }

  if (data.facialHair) {
    const base = linear(p.brows.color);
    const m = new THREE.Mesh(
      geometry(data.facialHair),
      new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.7, sheen: 0.6, sheenColor: base.clone().lerp(new THREE.Color(1, 1, 1), 0.3) }),
    );
    m.name = "facialHair";
    meshes.push(m);
  }

  if (data.headwear) {
    const m = new THREE.Mesh(geometry(data.headwear), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.6, sheen: 0.5, sheenRoughness: 0.4, sheenColor: new THREE.Color(1, 1, 1), clearcoat: toon ? 0.3 : 0 }));
    m.name = "headwear";
    meshes.push(m);
  }

  if (data.jewelry) {
    const m = new THREE.Mesh(geometry(data.jewelry), new THREE.MeshPhysicalMaterial({ color: 0xe0b85c, metalness: 1, roughness: 0.25 }));
    m.name = "jewelry";
    meshes.push(m);
  }

  if (data.brows) {
    const m = new THREE.Mesh(geometry(data.brows), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, sheen: 0.4, specularIntensity: 0.3 }));
    m.name = "brows";
    meshes.push(m);
  }

  const cloth = () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.82, sheen: 0.7, sheenRoughness: 0.6, sheenColor: new THREE.Color(0.35, 0.35, 0.35) });
  const outfit = new THREE.Mesh(geometry(data.outfit), cloth());
  outfit.name = "outfit";
  meshes.push(outfit);

  if (data.lower) {
    const m = new THREE.Mesh(geometry(data.lower), cloth());
    m.name = "lower";
    meshes.push(m);
  }
  if (data.shoes) {
    // Dress shoes are polished leather; sneakers and boots are matte.
    const dress = p.lower.shoes === "dress";
    const m = new THREE.Mesh(geometry(data.shoes), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: dress ? 0.3 : 0.7, clearcoat: dress ? 0.9 : 0.1, clearcoatRoughness: 0.15, sheen: dress ? 0 : 0.4 }));
    m.name = "shoes";
    meshes.push(m);
  }

  for (const m of meshes) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (p.glasses !== "none") group.add(buildGlasses(p, rig));
  if (p.earrings !== "none") group.add(buildEarrings(p, rig));
  const full = bodyMode === "full";
  if (full) {
    // Grounding: a soft contact shadow on the floor under the feet.
    const fig = rig.figure!;
    const w = (fig.shin.b[0] + 1.6 * fig.sx) * 2.2;
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.7), new THREE.MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, toneMapped: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, rig.cut + 0.005, fig.shin.b[2] + 0.4 * fig.sx);
    shadow.name = "floorShadow";
    shadow.renderOrder = -1;
    group.add(shadow);
  }

  // Idle animation: blink every few seconds, gentle sway.
  const timing = new Random(`${p.seed}/idle`);
  const phase = timing.range(0, 6);
  const period = timing.range(3.4, 5);
  group.userData = {
    params: p,
    top: data.top,
    bottom: data.bottom ?? rig.cut,
    bustBottom: rig.figure ? rig.shoulderY - 2.35 * rig.figure.sy : BODY_BOTTOM,
    headBottom: real ? -1.62 : -1.25,
    halfWidth: rig.figure?.halfWidth ?? 1.6,
    style,
    body: bodyMode,
    tick: (t: number) => {
      const k = ((t + phase) % period) / 0.16;
      const blink = p.expression === "laugh" ? 0 : k < 1 ? Math.sin(k * Math.PI) : 0;
      for (const e of eyes) e.setLids(blink);
      group.rotation.y = 0.14 * Math.sin(t * 0.55 + phase);
      // A standing figure turns about its feet; tilting would swing them.
      if (full) return;
      group.rotation.x = 0.025 * Math.sin(t * 0.8 + phase);
      group.rotation.z = 0.02 * Math.sin(t * 0.43 + phase);
    },
  };
  return group;
}

export function disposeAvatar(group: THREE.Object3D) {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        for (const v of Object.values(m)) if (v instanceof THREE.Texture && v !== pores && v !== blob) v.dispose();
        m.dispose();
      }
    }
  });
}
