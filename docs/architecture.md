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

2. **Theme Token Architecture**
   - All colors, borders, elevations, typography, and active/hover/error/preview states live in semantic CSS custom properties (e.g., `--ss-bg-canvas`, `--ss-bg-panel`, `--ss-bg-dialog`, `--ss-border`, `--ss-accent`, `--ss-selection-active`, `--ss-viewport-bg`, `--ss-preview-add`, `--ss-preview-remove`).
   - v1 ships with the dark theme matching the audited Onshape dark mode.
   - `web/src/themes.ts` overrides those root variables. Most themes are made by `make()` from seven or eight colors (bars, panel, text, accent, fill, 3D view, part); it works out the rest and darkens or lightens a color until it can be read. A new theme is one line in `THEMES`.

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
   - Settings UI with themes, own colors, mouse schemes and shortcuts (done).
   - Case-by-case decisions on unsupported Onshape features from the audit gap list.
   - Optional Tauri desktop wrapper & WASM sketch solver acceleration.

## Autosave and version history

`server/src/history.mjs` keeps what a document was like after every change, in `projects/.history/<document>/` (or `SOLIDSHAPE_HISTORY_DIR`):

| File | What it is |
| --- | --- |
| `now.json` | The last state. It is loaded after a restart of the server or a crash of the CAD engine. |
| `log.jsonl` | One line for each change ("Part Studio 1 :: Insert feature : Extrude 1"), only added to. |
| `<mark>.sc` | The Part Studios themselves without the engine's cache, 1–3 KB each. A studio that did not change is not written again. |

- **What it costs.** A state is noted one second after things go quiet, ten seconds at the latest. The engine writes one working copy (about 35 ms for a plate with 240 holes), which the next feature preview needs anyway. Everything after that happens outside of the engine's queue.
- **How much stays.** Every change of the last day, one per 10 minutes for a week, one per hour for 60 days, then one per day. Named versions always stay.
- **The document's own file** is brought up to date six seconds after the last change (Settings → Save files automatically). If another program changed or moved the file, it is left alone and a message says so.
- **Looking back.** Opening an older state loads it as the document; until "Return to Main" or "Restore to Main…" the server refuses every change to it. Restoring adds a line to the history and takes nothing away.
- **Unsaved work.** New and Open no longer ask. A document with work that is in no file is listed under Open and save → Not saved, for 30 days if it never had a file.
- **Engine crash.** The engine is started again with the last noted state.
- **Undo goes on through it.** The engine forgets its steps when another tab, or the document, is opened. Then undo loads the state before from the history (`travel`), about a quarter of a second for a small part, and redo the one after. Each line tells in `undo` how many steps the engine had and which line an undo went back to, so `trail` can leave out what was undone. Only the open tab goes back; what it takes from others is as it is there now. Changes within the same second are one step then, and what was thinned out is gone.

## Features made of several steps

Some Onshape options have no single SolidCraft command. The dialog's `build` then returns more than one:

- `before`: steps that run first, such as a plane or a sketch drawn for the feature (`draw`). The server notes them in `parts`, leaves them out of the feature list and deletes, moves and edits them along with the feature. Sketches the engine itself makes for a picked face are hidden the same way (`faceSketches`).
- `iso`: how many isocurves to show. The preview worker computes them and the viewport draws them over the preview only.

A feature whose values were measured from other geometry (`follow.ts`, `isWorkedOut`) is built again when something above it changes.

## Studios that use each other

SolidCraft links a component to a file, so a studio that others take parts from gets a file of its own in
`.history/links`, named after the tab's key and written when it is needed (`server/src/links.mjs`). Each tab notes the
state it is in (`rev`) and the states of the tabs it takes from (`from`). When a tab is opened and one of these has
moved on, the linked parts and inserted variables are brought up to date first, going back through every studio in
between. That is part of opening the tab, so it is no step that undo would take back.

Whoever wants only some parts of a studio, or one of its configurations, gets a file of just that, a pick
(`<key>-<pick>.sc`). The preview engine makes it by taking the other parts out of a copy. The tab that wants it keeps
in `picks` what it is, so it can be made again, and a part that is renamed is renamed there too.

Derived uses `component.insert_design`, and changing it `component.relink`, which keeps the faces that later features use.

## Assemblies

An assembly is a tab of its own type whose file holds linked components. The state gets one extra slot, `assembly`: instances, joints and relations. Each entry of `bodies` is one part of one instance, with `place`, the matrix that puts it there; instances of the same studio share one `Shape`, so only the matrix is sent when something moves.

- **Two spaces.** `model.mesh` answers where the part was drawn, `model.faces` and `model.edges` where its first instance stands. `unplace` (`geometry.mjs`) brings the latter back, so a shape does not depend on its instance.
- **Names.** The engine gives the parts of a first instance plain names and numbers the others, and names them anew when one goes. `followInstances` carries colors, hidden parts and labels along.
- **Joints** use the same dialog as features (`features/joints.ts`) and are previewed the same way.
- **Dragging** shows every step in the preview engine; letting go makes it one step in the document.
- **An inserted assembly** comes in without its structure, as one rigid component.

## Drawings

A drawing is a tab of its own type with one SolidCraft drawing in its file (`server/src/drawing.mjs`). That of a Part Studio is in a copy of the studio, since the engine takes dimensions only from the design a drawing belongs to; when the studio changes, the drawing is put into a new copy (`writeWithDrawings`, `meta.drawn`). That of an assembly holds it as a linked component. The state gets the slot `drawing`: the sheets, what is on the open one with its place on paper, and the sheet as SVG.

- **The engine draws, the browser shows.** `SheetView` puts the SVG on the page as it is. Nothing is laid out twice, so the screen, the PDF and the DXF agree. An unseen copy with wide lines takes the clicks.
- **Names.** The engine names things in base 32 letters and writes the same number in digits into the SVG.
- **A click on a line** is answered by `drawing.scene.line`, which gives the edge of the model behind it. `measure` turns one or two such clicks into a dimension and asks for it with `dry_run`, which is also the preview.
- **Model dimensions** (`server/src/model-dimensions.mjs`) come from the engine. For those it cannot place, say because a fillet took the corner, the same distance is looked for between other faces, edges and centers. Then they are laid out in rows beside the views.
- **Open and closed.** The model waits while its drawing is open. `showTab` closes the drawing before it brings the linked part up to date and then opens it again. The preview engine rests in the meantime.

## What is read and sent

After a change only what is new is read from the engine and sent to the browser (`server/src/cache.mjs`):

- **Marks.** The engine's timeline notes how long each feature took to build. That number is new when the feature is built again and comes back with undo. Marks of the features behind a part, along with its place among the parts those features made, tell whether the part still is the one read before. A file does not keep the times, so the marks are remembered per file.
- **Shapes.** The triangles, edges and faces of a part are a `Shape`: written to JSON once, and in a state only a number. Details of sketches work the same way. Up to 150 million characters are kept, those not used longest go first.
- **Browsers.** Each window has an id (`X-Browser`, or `?browser=` on the WebSocket). An answer adds `shapes` with only the ones that window lacks; `unpack` in `web/src/api.ts` puts them back, and asks `/api/shapes` for any it is missing. The window that made a change gets the state in its answer, the others over the WebSocket. `seq` keeps an older state from replacing a newer one.
- **Large parts.** `model.mesh` refuses more than 16,384 triangles; those parts are read from an STL file instead.
- **Remote clients** get answers and app files compressed. The computer itself gets them as they are, which is faster there. `x-forwarded-for` tells clients behind `tailscale serve` from local ones.
- **New version.** The server names the app's script when a window connects. A window running another one reloads itself, once.
- **In the viewport** a part that did not change keeps its geometry on the graphics card, and picking tests boxes of 64 triangles before the triangles themselves. Materials, compiled shaders and label pictures are shared and kept (`scene.ts`). The panels around it are drawn again only when what they show is different (`steady.tsx`).

## Keeping it quick

The engine needs about 1.5 ms for a message however small, and 3–15 ms for an ordinary change. Nearly everything else that can take time is arranged around it:

- **One message.** A change and all questions about the design after it go to the engine together (`lookAfter`, `run`). Answers are remembered until the next change (`memo`).
- **Two engines** (`server/src/twin.mjs`). Every change is made in both at the same time. Previews run in the second and are taken back with undo; history and files are written from it. Before use the two are compared, and if they ever differ the second loads the document again. `SOLIDSHAPE_DEBUG=1` prints why.
- **Previews come twice.** First as triangles, with faces and edges guessed from them (`guessGeometry`); once the values stay the same for 50 ms, with the real ones. When the dialog is accepted with the values on screen, those shapes are taken over and not read again.
- **Detailed parts are shown before they are read.** Real faces, edges and sizes cost 1–3 ms per face. Parts that would take more than 40 ms arrive as triangles marked `rough`, and `refine` has the second engine read the rest, in steps of 40 ms, so that it never holds up the next change. Until then a part marked `rough` cannot be selected.
- **Nothing waits on screen for the engine.** A shape just drawn stays until the sketch has it (`laid` in `SketchTools.ts`), an accepted dialog closes at once and only comes back if the engine refuses, a renamed row shows its new name. The viewport changes in layout effects, so in the same frame as the page around it.
- **Start-up.** Writing a part to a file for the first time takes the engine a second, so both do it once when the server starts (`warmUp`).

What is left for heavy parts is the engine's own time: cutting through a plate with 240 holes takes it about half a second.

## Host and client

The top bar shows the computer that runs the CAD engine (host) and the one with the browser (client), from `/api/devices`. The host's popup holds what is the same for every device, for now only automatic saving.

The client button (or Ctrl+,) opens the settings window (`web/src/components/Settings.tsx`): General, Appearance, 3D view, Mouse and touchpad, Toolbars, Keyboard shortcuts, Experimental features (Fill Pattern and Advanced Threads are placeholders; check `experimental` along with the feature). Every change holds at once.

- **Kept in the browser:** everything but the shortcuts, in `localStorage` under `solidshape.settings`. `web/src/settings.ts` has the list, the defaults and a check for each value, used for stored settings and imported files alike.
- **Kept on the host:** the keyboard shortcuts (`/api/prefs`), so they are the same on every device.
- **View settings** are what a window opens with; the menu under the view cube changes them until the page is loaded again. Orient normal to sketch on edit is the exception, as in Onshape: it is remembered.
- **Edges in the 3D view:** `partOutline` in `web/src/viewer/bodyModel.ts` splits the outline of a part into sharp and tangent edges, by the exact normals of the faces on both sides. It only runs when tangent edges are not simply shown. Onshape's Named views, Previous view, Graphics preferences, View in high quality, Highlight boundary edges and Show default planes are left out of the menu on purpose.
- **Changing themes:** every theme can be changed by the seven colors of `ThemeColors`, but a built-in one is never replaced. Changes are a `draft` that is never stored and goes with the settings window or another theme; saving puts them in `saved`, listed under Custom Themes and named after the theme with a star. `build()` lays only the shades that a changed color touches over the theme it came from (`base`), so the rest looks exactly the same. Dark letters on a lighter panel make a light theme. What is drawn over the 3D view follows its background instead. A theme file holds one name, its seven colors and its base. Settings of older versions are turned into this by `older()` in `settings.ts`.
- **Toolbars:** `web/src/toolbars.ts` lists every tool once; the toolbars, their settings and the icons of the search all read it. A layout is only ids and `|` for dividers, per toolbar, and a toolbar that is missing is as it comes. Tools in a menu can also be buttons of their own; the button with the menu has a `+` behind its id. `Arrange.tsx` is the row to drag, in the toolbar (right-click, Rearrange toolbar) and in the settings.
- **Mouse schemes** are tables in `web/src/viewer/navigation.ts`, read by the 3D view. Drawing sheets take only the scroll settings from it.
