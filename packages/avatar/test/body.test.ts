import { test } from "node:test";
import assert from "node:assert/strict";
import { BOTTOM_LIST, SHOES_LIST, generateAvatar } from "../src/params.ts";
import { meshAvatar } from "../src/mesh.ts";
import { buildRig } from "../src/head.ts";

const minY = (a: Float32Array) => {
  let m = Infinity;
  for (let i = 1; i < a.length; i += 3) m = Math.min(m, a[i]!);
  return m;
};

test("full bodies stand on the floor in bottoms and shoes, in every 3D style", () => {
  for (const style of ["soft", "toon", "real"] as const) {
    const p = generateAvatar("ada");
    const m = meshAvatar(p, 0.6, style, "full");
    assert.equal(m.bodyMode, "full");
    assert.ok(m.lower && m.lower.positions.length > 0, `${style}: has bottoms`);
    assert.ok(m.shoes && m.shoes.positions.length > 0, `${style}: has shoes`);
    // Shoes reach the floor; the body is much taller than a bust.
    assert.ok(Math.abs(minY(m.shoes.positions) - m.bottom) < 0.1, `${style}: shoes on the floor`);
    assert.ok(m.top - m.bottom > 7, `${style}: full height`);
  }
});

test("busts don't carry lower-body parts, and soft busts keep their original rig", () => {
  const m = meshAvatar(generateAvatar("kwame"), 0.6, "soft", "bust");
  assert.equal(m.lower, null);
  assert.equal(m.shoes, null);
  assert.equal(buildRig(generateAvatar("kwame"), "soft").figure, null);
  assert.ok(buildRig(generateAvatar("kwame"), "real").figure, "realistic busts use the full figure");
});

test("realistic heads have realistic proportions", () => {
  const p = generateAvatar("obi");
  const soft = buildRig(p, "soft"), real = buildRig(p, "real");
  // Smaller eyes, a longer face, broader shoulders relative to the head.
  assert.ok(real.eye.r < soft.eye.r * 0.85);
  assert.ok(real.mouth.y < soft.mouth.y);
  assert.ok(real.figure!.halfWidth > 2.5);
});

test("lower-body options are settable, validated, and don't change the rest of the avatar", () => {
  for (const bottom of BOTTOM_LIST) assert.equal(generateAvatar("x", { bottom }).lower.style, bottom);
  for (const shoes of SHOES_LIST) assert.equal(generateAvatar("x", { shoes }).lower.shoes, shoes);
  assert.equal(generateAvatar("x", { bottomColor: "#123456" }).lower.color, "#123456");
  // Junk falls back to the seed.
  const junk = generateAvatar("x", { bottom: "<svg>" as never, bottomColor: "red;}" as never });
  assert.equal(junk.lower.style, generateAvatar("x").lower.style);
  assert.equal(junk.lower.color, generateAvatar("x").lower.color);
  // Choosing bottoms never changes the face, hair or top.
  const { lower: _a, ...a } = generateAvatar("sofia", { bottom: "skirt", shoes: "boots" });
  const { lower: _b, ...b } = generateAvatar("sofia");
  assert.deepEqual(a, b);
});
