# Zuri

Turns any string (user ID, email, name) into a unique 3D or flat 2D avatar. Same seed, same face, every time. For developers who want a real face for each user, with a landing page, docs and framework components.

- **Live:** https://zuri.brightkumedzro.com (the old zuri-olive.vercel.app redirects here)
- **Code:** https://github.com/bright-kumedzro/zuri.git
- **Status:** In progress · last updated 2026-12-12 (last commit 2026-11-26)

## Run it
pnpm workspace (pnpm-workspace.yaml).
- `pnpm install`
- `pnpm dev` — landing page on http://localhost:5180, contact sheet at `/lab.html`
- `pnpm dev:viewer` — v0 realistic engine viewer on port 5181
- `pnpm test`, `pnpm typecheck`, `pnpm build`
- `pnpm assets` — rebuilds the v0 engine's assets; needs `../zuri-vendor` (MakeHuman data)
- Deploy: Vercel project (linked in `.vercel/`). `vercel.json` builds `@zuri/web` into `apps/web/dist`. No env var names are documented; a `.env.local` exists but was not read.

## Where things live
- `packages/avatar` — the main engine: params, signed-distance-field parts, mesher, worker pool, stage, snapshots. Published as `@brightkumedzro/zuri-avatar`.
- `packages/react`, `packages/vue`, `packages/svelte` — `<Avatar seed="…" />` components, safe for server rendering.
- `packages/core`, `packages/three`, `apps/viewer` — v0 realistic engine built on MakeHuman CC0 data.
- `apps/web` — landing page (`index.html`), docs (`docs.html`), dev contact sheet (`lab.html`).
- `apps/web/public/avatars` — pre-rendered wall images. Re-render after engine changes (see README, "Develop").
- `tools/compile_assets.py` — builds the v0 assets.
- `artifact/` — promo files (e.g. `zuri-portfolio-loop.mp4`); untracked in git.
- Sibling folders `../zuri-vendor` (MakeHuman data), `../zuri-shots` and `../zuri-shot` (scratch renders and scripts) and `../zuri-previews` (screenshots) support this project. They are not part of the repo.

## Rules for this project
- Everything is generated from code. No downloaded meshes or textures for the stylized engine.
- Determinism matters: bump `params.version` in `packages/avatar/src/params.ts` whenever a change alters existing faces.
- Every style draws the same `AvatarParams`, so one seed is the same person in every style.
- Inclusive by design: 14 skin tones, and every hair texture is possible for every tone.
- Licence: code MIT, MakeHuman-derived data CC0.

House rules (apply to everything Bright builds):
- Plain language everywhere: UI text, docs, commit messages. No jargon or AI-sounding phrases.
- Light and dark themes using the portfolio's colour tokens (see portfolio/src/app/globals.css); follow the system setting until the visitor toggles; remember the choice in localStorage key `theme`.
- No native browser dropdowns (`<select>`) and no `alert()` / `confirm()` / `prompt()`. Use custom, keyboard-accessible components.
- Style scrollbars (thin, themed, light and dark). Keep native scrolling; no scroll hijacking.
- Empty and error states use Storyset illustrations recoloured to the accent, with an "Illustrations by Storyset" credit link.
- Security first: escape user content, validate input, check auth and ownership on every route, secrets only on the server, keep dependencies patched. Get an independent security review before shipping anything that holds user data.
- Never commit secrets (.env files, tokens).

## Progress
### Done
- Soft 3D, flat 2D (SVG, no DOM needed) and Toon 3D styles; PNG, SVG and GLB export; live 3D.
- Six face archetypes (params v2), 16 hairstyles, 22-piece wardrobe plus accessories.
- Full-body and realistic avatars with distinct male and female builds.
- React, Vue and Svelte components, tested in fresh Next.js 16, Nuxt 4 and SvelteKit 3 apps.
- Landing page and docs; moved to zuri.brightkumedzro.com. Listed on the portfolio Playground.

### Next
- Hosted image API (`/v1/avatar/{seed}.png`): headless render plus CDN. The pricing page is copy only; there is no billing, API keys or hosted API.
- Customizer UI (override any trait).
- More style packs (ankara/kente prints, hats, jewelry); better hair textures and beards.
- Social 3D (Meta-like proportions) style, and rigging for full-body characters.

### Known issues
- README "Status" still lists the framework wrappers as "next", but they shipped (commit b3afa6d). It also calls them `@zuri/react`; the published names are `@brightkumedzro/zuri-react`, `-vue`, `-svelte`.

## Keep this file current
When you finish a piece of work here, update **Progress** and the date in **Status**. Keep it short; old detail belongs in git history.
