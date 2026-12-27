<img src="assets/icon.svg" width="64" height="64" alt="">

# solidshape

An Onshape-inspired Part Studio web UI (dark mode first, customizable CSS theme tokens) powered by the open-source [SolidCraft](https://github.com/tangency-labs/solidcraft) CAD backend (MIT OR Apache-2.0) — built for localhost and remote laptop-to-desktop modeling over Tailscale, with **zero Onshape logos/trademarks** and **zero SolidCraft brand marks** covered by `LICENSE-BRAND`.

## Locked-in Decisions

- **Architecture:** Split compute & viewport — `solidshape-server` (Rust, embedding SolidCraft's `engine`, `doc`, `kernel`) runs on this Windows desktop; the React/TS + Three.js web UI runs on the client for 60+ fps local orbiting, picking, and hiDPI rendering.
- **Target:** Localhost + Tailscale PWA-installable web app for v1; optional Tauri desktop wrapper later.
- **Security:** Bind to loopback + Tailscale interface; expose via `tailscale serve` (HTTPS, no extra app login).
- **Theme:** Dark mode matching Onshape dark mode first, driven by semantic CSS variables/tokens so a Settings color picker / custom theme editor can be added post-v1.
- **Units & Input:** Metric defaults (`mm`, `deg`, `g`). Laptop-friendly trackpad gestures and responsive layout alongside classic Onshape mouse bindings.
- **Storage:** Native SolidCraft document format; save anywhere on disk. Default during development is `projects/` in this repo (git-ignored); installed builds will use a dedicated app projects folder.
- **Unsupported features:** Gray out or hide for v1, tracked in a full gap list during the audit for case-by-case post-v1 decisions.
- **Build plan:** Full Onshape Part Studio UI audit (with screenshots in `docs/screenshots/`, git-ignored) **before** implementing the Part Studio core MVP.

## Docs

- [`docs/architecture.md`](docs/architecture.md) — system design, theme token strategy, backend/frontend contract, and roadmap
- [`docs/onshape-part-studio-audit.md`](docs/onshape-part-studio-audit.md) — persistent UI audit checklist, dialog specs, and SolidCraft gap list
- `docs/screenshots/` — reference captures from the logged-in Onshape Part Studio audit
- `docs/command-mapping.md` — (to be created after audit) UI control → SolidCraft command mapping

## Environment Note

- Installed: `git`, `node`, `npm`, `winget`.
- To install when starting backend builds: Rust (`rustup`/`cargo`) and Visual Studio C++ Build Tools (this Windows PC is the desktop compute host).
- Upstream SolidCraft reference commit checked: `1551075095c1dee8473104478e865a814d2ffcb9`.
