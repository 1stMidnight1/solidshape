<img src="assets/icon.svg" width="64" height="64" alt="">

# solidshape

An Onshape-inspired Part Studio web app (dark and light themes, customizable shortcuts and mouse controls) powered by the open-source [SolidCraft](https://github.com/tangency-labs/solidcraft) CAD backend (`v0.76.0`, MIT OR Apache-2.0) — built for localhost and remote laptop-to-desktop modeling over Tailscale, with **zero Onshape logos/trademarks** and **zero SolidCraft brand marks**.

## How it is built

- `server/src/server.mjs` is what everybody connects to: the page, the library of documents, and the way to the open ones.
- `server/src/studio.mjs` runs one open document in a process of its own, with two headless SolidCraft engines: one holds the document, the other makes previews and files.
- `web/` is the page: the list of documents at `/`, a document at `/d/<id>`.

## Accounts

The first time, SolidShape asks for an owner account; this works on the host computer, or on a device signed in to the same Tailscale account. The owner and admins invite others with one-time links (Host settings, Users). Documents belong to accounts and are shared with other accounts, who can then edit them. Accounts, hashed passwords and sign-ins are only on the host, in `accounts.json` of the data folder. If the owner forgets the password: open SolidShape on the host at `http://localhost:4040` and choose "Forgot password?".

## Working together

Several people can have a document open, each at a tab of their own or together at the same one. Pictures in the top bar and on the tabs show who is where; a click goes there. Changes show up for everyone at once, assemblies and drawings follow the parts others change, and undo is shared. A tab has one open sketch at a time: others can join in or go on with other features meanwhile.

## Host settings

Click the host name at the top right, then **Host settings…** (owner and admins): start with the computer, keep it awake, folders, how many documents stay open, Tailscale access with a QR code, users, performance, daily backups and recent activity. Members see the performance page.

A backup is a folder `SolidShape backup <date>` with `Documents` (every file as it is) and `Data` (version histories, accounts and settings). Everybody can restore their own documents from the Trash page. To restore a whole host, stop SolidShape and copy both folders back.

## More than one host

Other computers can work for the same accounts: on their first page, select **Connect to an existing host**, or use Host settings, Hosts. The main host keeps the accounts and says who may open what. A linked host belongs to one account and keeps synced copies of its documents, with their history. A document runs on one host at a time; whoever opens it elsewhere is passed on to that one. If the main host is off, a linked host goes on with its copies and sends the changes later: different tabs are combined, and of a tab that was changed twice both versions stay until one is chosen. A host can also be lent to other accounts, whose documents then run there without leaving anything behind. See [`docs/add-a-host.md`](docs/add-a-host.md).

Only the main host has to be reachable; linked hosts open all connections themselves. All hosts need the same version of SolidShape and SolidCraft.

## Files

Documents are ordinary `.sc` files that SolidCraft opens too. New ones go to `Documents\SolidShape`, those of other accounts to a folder of theirs in it; the history, settings and the list itself are in the data folder (`%LOCALAPPDATA%\SolidShape`, or `projects/.history` where that exists).

## What's Included in V1

- **Full Onshape Part Studio Dark-Mode Audit** — measured exact colors, typography, layout geometry, toolbar buttons, split-button dropdowns, sketch tools/constraints, view cube menu, context menus, and 18 feature dialogs (local screenshots stored in `docs/screenshots/`, git-ignored).
- **`solidshape-server`** (`server/`) — Node.js HTTP + WebSocket compute server wrapping a persistent headless **`solidcraft-cli mcp --headless --structured`** B-rep engine session (`v0.76.0`), serving the web app, live WebSocket state/mesh sync, and STEP/STL/3MF/OBJ export.
- **SolidShape Web App** (`web/`) — Vite + React + TypeScript + Three.js + PWA:
  - Settings window with 37 themes that can all be changed and saved as your own, toolbars to rearrange, mouse schemes and keyboard shortcuts, built on semantic `--ss-*` CSS tokens.
  - Exact Part Studio shell: 40px document bar, 40px left rail, 36px feature/sketch toolbar with split-button dropdowns, `Alt+C` / `Ctrl+K` tool search, 200px resizable/collapsible Features tree + rollback bar + Parts list, 32px right rail, 30px tab bar, 3D ViewCube + display menu, bottom-right Measure / Section / Mass Properties pills.
  - Real 3D B-rep mesh viewport with crisp edge overlay, Top/Front/Right translucent planes, Origin triad, local face/edge/body picking, section clipping plane, and interactive 2D Sketch drawing (Line, Corner/Center Rect, Circle, 3-pt Arc, Point, Construction toggle).
  - Laptop-friendly navigation: Right-drag or `Alt`+Left-drag orbit, Middle-drag / `Shift`+Left-drag / two-finger horizontal scroll pan, wheel/pinch zoom.
  - Active V1 draggable 220px feature dialogs: Sketch, Extrude, Revolve, Fillet, Chamfer, Shell, Boolean, Mirror, Linear Pattern, Circular Pattern, Plane, Appearances, Section View, Measure, Mass Properties, Export.
  - Unsupported or post-V1 Onshape features grayed out with tooltips matching the full gap list in [`docs/command-mapping.md`](docs/command-mapping.md).

## Quick Start

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Download the engine, install and build (Windows, macOS or Linux):
   ```sh
   node setup.mjs
   ```
3. Run the server:
   ```powershell
   npm --prefix server start
   ```
4. Open **`http://127.0.0.1:4040`** — or share privately over Tailscale with `tailscale serve --bg 4040` (see [`docs/tailscale-setup.md`](docs/tailscale-setup.md)).

## Docs

- [`docs/architecture.md`](docs/architecture.md) — split compute/viewport architecture, theme token strategy, and delivery phases
- [`docs/design-tokens.md`](docs/design-tokens.md) — exact measured Onshape dark-mode colors, dimensions, typography, and `--ss-*` token reference
- [`docs/onshape-part-studio-audit.md`](docs/onshape-part-studio-audit.md) — full Part Studio UI, toolbar, sketch, menu, and 18-dialog audit
- [`docs/command-mapping.md`](docs/command-mapping.md) — complete Onshape → SolidCraft command matrix and post-V1 gap list
- [`docs/five-parts-comparison.md`](docs/five-parts-comparison.md) — five parts built by hand in Onshape and SolidShape, step by step, and what still differs
- [`docs/add-a-host.md`](docs/add-a-host.md) — another computer (Mac or PC) as a host with synced copies
- [`docs/tailscale-setup.md`](docs/tailscale-setup.md) — localhost, Tailscale HTTPS, PWA, and laptop control guide
