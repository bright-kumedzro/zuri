/**
 * Dev contact sheet: /lab.html?seeds=a,b,c&cols=4&size=320&framing=bust&post=sheet.jpg (&style=flat for 2D, &style=toon for toon 3D)
 * Builds every seed on the worker pool, tiles the renders, and optionally POSTs the sheet to :5199.
 */

import { AvatarFactory, createFlatAvatar, disposeAvatar, flatAvatarDataURL, generateAvatar, snapshotAvatar, type AvatarOptions, type Framing } from "@brightkumedzro/zuri-avatar";

const q = new URLSearchParams(location.search);
const seeds = (q.get("seeds") ?? "ada,kwame,amara,lin,sofia,tunde,maya,obi").split(",");
const cols = Number(q.get("cols") ?? 4);
const size = Number(q.get("size") ?? 320);
// &body=full renders standing figures; tiles default to portrait then.
const body = q.get("body") === "full" ? "full" : "bust";
const tileH = Number(q.get("height") ?? (body === "full" ? Math.round(size * 1.6) : size));
const framing = (q.get("framing") ?? undefined) as Framing | undefined;
const quality = Number(q.get("quality") ?? 1);
const baseOpts: AvatarOptions = {};
const opts = baseOpts;
for (const k of ["presentation", "expression", "hair", "outfit", "glasses", "facialHair", "accessory", "outfitColor", "accentColor", "faceShape", "bottom", "shoes", "bottomColor"] as const) {
  const v = q.get(k);
  if (v) (opts as Record<string, string>)[k] = v;
}
if (q.get("skin")) opts.skin = Number(q.get("skin"));

const sheet = document.createElement("canvas");
sheet.width = cols * size;
sheet.height = Math.ceil(seeds.length / cols) * tileH;
const ctx = sheet.getContext("2d")!;
document.body.append(sheet);

const factory = new AvatarFactory();

/** POST to the local receiver one file at a time, retrying, so bursts of exports don't drop files. */
let queue = Promise.resolve();
const upload = (name: string, body: string) =>
  (queue = queue.then(async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await fetch(`http://localhost:5199/?name=${encodeURIComponent(name)}`, { method: "POST", body });
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    console.warn(`lab: could not upload ${name}`);
  }));
const t0 = performance.now();
await Promise.all(
  seeds.map(async (seed, i) => {
    // &outfits=a,b,c gives tile i its own outfit, for wardrobe contact sheets.
    // &shapes=a,b,c does the same for face shapes.
    const each = q.get("outfits")?.split(",")[i], shape = q.get("shapes")?.split(",")[i];
    const opts: AvatarOptions = { ...baseOpts, ...(each && { outfit: each as AvatarOptions["outfit"] }), ...(shape && { faceShape: shape as AvatarOptions["faceShape"] }) };
    const img = new Image();
    if (q.get("style") === "flat") {
      img.src = flatAvatarDataURL(createFlatAvatar(seed, { ...opts, size }));
    } else {
      const style = q.get("style") === "toon" ? "toon" : q.get("style") === "real" ? "real" : "soft";
      const avatar = await factory.create(seed, { ...opts, quality, style, body });
      img.src = snapshotAvatar(avatar, { size, height: tileH, framing });
      // ?export=dir also saves each render as dir/<seed>.webp through the receiver.
      const dir = q.get("export");
      if (dir) {
        const webp = snapshotAvatar(avatar, { size, height: tileH, framing, type: "image/webp", quality: 0.86, transparent: q.has("transparent") });
        await upload(`${dir}/${seed}.webp`, webp);
      }
      disposeAvatar(avatar);
    }
    await img.decode();
    const x = (i % cols) * size, y = Math.floor(i / cols) * tileH;
    ctx.drawImage(img, x, y);
    const p = generateAvatar(seed, opts);
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(x, y, size, 16);
    ctx.fillStyle = "#fff";
    ctx.font = "11px system-ui";
    ctx.fillText(`${seed} · ${p.face.shape} · ${p.hair.style} · ${p.expression} · ${p.outfit.style} · ${p.facialHair}`, x + 4, y + 12);
  }),
);
const info = { total: Math.round(performance.now() - t0) };
document.title = "done";
(window as unknown as { labInfo: unknown }).labInfo = info;
const post = q.get("post");
if (post) await upload(post, sheet.toDataURL("image/jpeg", 0.88));
