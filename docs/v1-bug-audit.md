# SolidShape V1 Bug & Onshape Parity Audit

Date: `2026-12-27`  
Target: Almost identical UI & workflow parity with Onshape Dark Mode Part Studio (except neutral/original icons), themed in **Linux Mint Cinnamon Dark (Mint-Y-Dark-Green)** by default with switchable themes & live accent picker.

## A. User-Reported Issues (Root Causes Confirmed)

1. **Plane labels float above planes & glitch when orbiting**
   - *Cause:* Projected HTML `<div>` overlays updated through React state lagged behind the Three.js rAF loop and vanished/jumped near the frustum.
   - *Fix:* Render high-DPI canvas-textured `THREE.Mesh` labels **coplanar ON each plane** (`DoubleSide`, `polygonOffset`) in 3D space inside Three.js.
2. **Face selection looks wrong**
   - *Cause:* Only rendered a tiny orange sphere dot at `face.centroid`.
   - *Fix:* Server-side geometric classifier (`server/src/geometry.mjs`) assigns `triFaceIds` to every triangle in `model.mesh`; viewport highlights the **exact face triangles** in warm translucent orange + crisp boundary outline.
3. **Mint green color theme (Linux Mint Cinnamon Dark)**
   - *Fix:* Added full theme system (`web/src/themes.ts`) defaulting to **Mint Dark** (`#1e1e1e` / `#2b2b2b` / `#343635` / Mint-Y green `#4d9b54`–`#62be6f`), with **Mint Sage** and **Onshape Dark** presets plus live custom accent color picker in Settings.
4. **Clicking ViewCube face doesn't center on part**
   - *Cause:* `applyPreset()` rotated camera without updating `target` to the part bounding-box center or fitting distance.
   - *Fix:* Every ViewCube click centers on the model's bounding box, fits cleanly, and smoothly animates camera orientation.
5. **ViewCube overlaps spin arrows**
   - *Cause:* `58px` CSS cube rotated diagonally (`~82px`) inside a `110px` box overlapped absolute arrow buttons.
   - *Fix:* Replaced with a dedicated `152×152px` Three.js WebGL ViewCube with outer non-overlapping cardinal arrows and CW/CCW roll arrows.
6. **ViewCube missing corner/edge isometric picking & X/Y/Z axis triad**
   - *Fix:* Implemented full 26-zone raycast picking (6 faces, 12 edges, 8 corners) with live hover highlight + CAD Z-up RGB **X / Y / Z** axis triad with labels.
7. **Tangent / filleted edges don't render lines properly**
   - *Cause:* `THREE.EdgesGeometry(geo, 18)` guesses edges by dihedral angle, dropping all 0° smooth tangent fillet boundaries.
   - *Fix:* Emit exact triangle-pair boundaries wherever `triFaceIds[t1] !== triFaceIds[t2]` (plus naked edges + sharp fallback for unclassified surfaces) so **every tangent seam, fillet boundary, and circular hole rim** renders cleanly and highlights as a full curve on hover/select.
8. **Sketch plane selection doesn't allow selecting part faces**
   - *Cause:* `Sketch` dialog only offered a `<select>` of `Top / Front / Right`.
   - *Fix:* Wired `SelectionBox` accepting both default planes and planar part faces via SolidCraft's real `sketch.create({ plane: { face: [x, y, z] } })` schema (verified live: auto-projects face boundaries).
9. **Sketches don't render properly**
   - *Cause:* `Viewport3D.tsx` read `frame`, `start`/`end`, `center`, `point` instead of SolidCraft `0.75.0`'s real `sketch.inspect` schema: `plane: { origin, x_dir, y_dir }`, `start_at`/`end_at`, `center_at`, `at` — and didn't render `arc` curves at all.
   - *Fix:* Fixed all curve/point/frame parsers + added circular arc tessellation, dashed construction styling, origin/endpoint snaps, live 3-point arc preview, sketch grid, and DOF status badge.
10. **Can't extrude faces**
    - *Cause:* `Extrude` dialog sent `sketch` and `face: "<string name>"` together; SolidCraft requires omitting `sketch`/`profiles` and sending `face: [x, y, z]` + `face_body`.
    - *Fix:* Clean sketch-vs-face mutually exclusive payload + multi-face coplanar support (`faces: [...]`).

## B. Additional Bugs & Differences Caught During Deep Audit

11. **`Extrude` Symmetric / Negative / Thin payload bugs:** Sent `symmetric_offset: true` (wrong — must be `direction: "symmetric"`), negative `distance` (must be `direction: "negative"`), and `thin: 2` (must be `thin: true, thickness: 2`). Fixed + added `Through all`, `Up to next`, `Starting offset`, `Second end position`, and `Draft` outward/inward.
12. **`Revolve` dialog** missing face picking, `Solid/Surface/Thin`, `One direction / Symmetric / Full`.
13. **`Shell` dialog** missing `Hollow` (empty `faces: []`) mode and clean face chip picking.
14. **`Chamfer` dialog** missing `Distance & angle` option and `Flip`.
15. **No hover feedback on 3D faces/edges** prior to clicking — added live hover raycast highlight for both faces and curved edge loops.
16. **No live Feature Editing** (`timeline.inspect` + `timeline.edit`) — double-clicking features did nothing except show a toast. Wired real inspection & editing for Extrude, Fillet, Chamfer, Shell, Plane, Revolve, and Sketches.
17. **Inline browser `window.prompt()`** used for renaming features/parts — replaced with inline tree input editing matching Onshape.
18. **Multi-tab Part Studios shared one backend state** — upgraded `server.mjs` to store/swap per-tab `.sc` snapshots so each Part Studio tab is genuinely independent.
19. **Missing solid features already supported by SolidCraft:** Added real working dialogs for **Sweep**, **Loft**, **Thicken**, **Draft**, **Rib**, **Hole**, **Split**, **Transform (`solid.move`)**, **Delete part**, **Delete face**, **Move/Offset face**, **Curve pattern**, and right-rail **Variable Table (`parameters.*`)**!
20. **Sketch mode UX gaps:** `Dimension` tool wasn't interactive, `Orient normal to sketch` used stale frame ref, `Arc` preview drew V-lines instead of a real arc, `Escape` didn't clear draft/active tool/dialog, and `DOF` status wasn't displayed.
21. **Context menu gaps:** Empty canvas, default planes, and bottom tabs lacked Onshape-style right-click context menus.
22. **Rollback bar & tree UX:** Features lacked hover eye toggles, and rollback bar could only be reset to end via button rather than clickable/step-able positions.
23. **Top bar & Right rail polish:** Streamlined TopBar (removed noisy engine string pill into subtle status dot + clean `Settings` button with theme/accent popover), anchored RightRail vertically like Onshape.
24. **Keyboard shortcuts:** `Shift+1..7` / `Shift+7` Iso (Windows sends `Shift+7` = `&`), `Ctrl+Z/Y`, `Escape` cancels dialogs/drafts, `Enter` confirms active dialog, `Space` clears selection, `F` fits, `N` normal-to.
25. **Section view** orientation + plane cap stability, and clean error reporting in dialog banners instead of failing silently.
