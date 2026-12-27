# SolidShape Architecture

## Overview

```text
Client (Laptop / Desktop Browser / PWA; Tauri wrapper post-v1)
  ├── SolidShape Web UI (React + TypeScript + semantic CSS theme tokens)
  ├── Local 3D Viewport (Three.js / WebGL or WebGPU)
  └── Local topology picking (per-triangle faceId, edgeId, vertexId buffers)
            │
            │  HTTP + WebSocket (localhost or Tailscale via `tailscale serve`)
            ▼
Desktop Compute Host (This Windows PC)
  ├── solidshape-server (Rust, pinned SolidCraft crates: engine, doc, kernel)
  ├── Executes B-rep rebuilds, booleans, fillets, STEP/STL/3MF exports
  ├── Runs optional photorealistic/product renders (streams PNG back)
  └── Stores SolidCraft native project files in a dedicated local folder
```

## Key Design Decisions

1. **Web UI for 1:1 Part Studio ergonomics**
   - Onshape is a web app; CSS layout, floating draggable feature dialogs, dropdowns, SVG icons, and keyboard shortcuts map cleanly and accurately without `egui` immediate-mode compromises.
   - Zero proprietary Onshape assets, logos, or trademarks; original geometric SVG icons organized to match Part Studio muscle memory.

2. **Theme Token Architecture (Dark First, Custom Themes Post-V1)**
   - All colors, borders, elevations, typography, and active/hover/error/preview states live in semantic CSS custom properties (e.g., `--ss-bg-canvas`, `--ss-bg-panel`, `--ss-bg-dialog`, `--ss-border`, `--ss-accent`, `--ss-selection-active`, `--ss-viewport-bg`, `--ss-preview-add`, `--ss-preview-remove`).
   - v1 ships with the dark theme matching the audited Onshape dark mode.
   - Post-v1 Settings can add a live theme switcher and color picker simply by overriding those root variables and saving presets to `localStorage` / server config.

3. **Networking & Security**
   - Server binds only to loopback (and Tailscale as configured), never publicly.
   - Remote laptop access uses `tailscale serve` for automatic HTTPS and Tailscale network identity without a separate app login.
   - Raw SolidCraft `--control` TCP port is never exposed directly; `solidshape-server` provides a typed HTTP + WebSocket API.

4. **File Storage & Units**
   - Default units: **metric** (`mm`, `deg`, `g`).
   - Users can save CAD projects **anywhere on disk** (picker/path configurable).
   - Default save location during development: `projects/` inside the `solidshape` project folder (git-ignored). For installed builds later, default to the app's configured projects directory (note: on Windows, `Program Files` requires admin rights to write, so use a user-writable default like `%LOCALAPPDATA%\SolidShape\Projects` or a portable `data/projects/` folder next to the executable).
   - Files remain in SolidCraft's native format so they stay compatible with stock SolidCraft.

   - A `.sc` file holds one design, so the studio that is open goes into the file itself and the others go into a folder beside it, `<name> studios/`. Move or copy the two together.
   - What SolidCraft has no field for is stored as document metadata. `app.solidshape.ui` holds dialog values, hidden items, colours and dimension text positions; `app.solidshape.studios` lists the studios in tab order. The engine accepts only an object under a reverse-DNS key, at most 64 KiB each; larger studio data is deflated.

5. **Input & Laptop Compatibility**
   - Support both classic Onshape mouse bindings (right-drag orbit, middle-drag pan, scroll zoom) **and** laptop trackpad ergonomics (two-finger scroll/pan, pinch-to-zoom, modifier-drag orbit options).
   - Responsive layout tuned for laptop viewports (e.g. 1280×720–1440×900) as well as large desktop monitors.

5. **Viewport & Picking Contract**
   - Do **not** stream rendered pixels/video for camera interaction.
   - The server streams compact tessellated meshes alongside topology ID buffers (`faceId` per triangle, `edgeId` polylines, `vertexId` points) so hover/selection/orbit stay instantaneous on the laptop GPU.
   - Sketching starts over WebSocket; if remote dragging latency ever feels noticeable, the 2D sketch solver slice can be compiled to WASM on the client post-v1.

## Delivery Phases

1. **Phase 0 — Full Onshape Part Studio Audit**
   - Walk through the logged-in Onshape Part Studio (dark mode): shell/chrome, toolbars, dropdowns, context menus, sketch mode, feature dialogs, right-edge panels, and bottom tab bar.
   - Capture screenshots into `docs/screenshots/` (git-ignored, kept inside this project) and record every control/field in `docs/onshape-part-studio-audit.md`.
   - Clone SolidCraft shallowly (in `upstream/solidcraft`, git-ignored) and map every audited control to SolidCraft commands/crates to build the full **supported vs. unsupported gap list**.
2. **Phase 1 — Toolchain & Core Backend (`solidshape-server`)**
   - Install Rust + Visual Studio C++ Build Tools on this PC (with user go-ahead).
   - Build thin adapter wrapping SolidCraft's pinned `engine`/`doc`/`kernel` with HTTP/WS endpoints, file management, and mesh + topology ID streaming.
3. **Phase 2 — Part Studio Core MVP (Web UI + PWA)**
   - Shell chrome, dark mode token system, Three.js viewport + view cube + local face/edge/vertex picking.
   - Core features: Sketch, Extrude, Revolve, Fillet, Chamfer, Shell, Boolean, Mirror, Pattern, Plane, Measure, Export.
   - Unsupported audited controls hidden or grayed out with tooltips per the gap list.
   - Configure PWA manifest + `tailscale serve` runbook.
4. **Phase 3 — Post-V1**
   - Settings UI with custom theme / color picker + light theme preset.
   - Case-by-case decisions on unsupported Onshape features from the audit gap list.
   - Optional Tauri desktop wrapper & WASM sketch solver acceleration.
