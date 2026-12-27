# Onshape vs SolidShape Workflow Parity Audit

Manual click-by-click comparison performed on **2026-12-27** across Onshape Part Studio and SolidShape (`v0.1.0`, SolidCraft `v0.75.0` backend) with **no CLI shortcuts** inside SolidShape.

## Summary of Architecture Upgrades

- **Isolated dual-worker live preview (`server/src/server.mjs`):** Added a warm second `SolidCraftBridge` (`previewBridge`) alongside the authoritative session. `POST /api/preview` syncs a snapshot to `_preview_sync.sc` only when `activeTabId:revision:active_sketch` changes, runs `timeline.redefine` (with optional `timeline.roll_to`) or the candidate feature command, and returns classified `bodies` (`triFaceIds`, `edgeSegments`, `edgePolylines`) without touching undo/redo or dirty state.
- **Unified feature editing (`POST /api/feature/redefine` + `web/src/components/FeatureDialogs.tsx`):** Removed the separate generic `Edit:` box completely. Double-clicking any feature now calls `timeline.inspect`, maps `info.type` back to its creation dialog via `detectDialogKindFromFeature`, pre-populates fields and original entity chips, rolls back/dims downstream features in the tree, renders the live preview with the working `Final` toggle and opacity slider, and commits edits in place via `timeline.redefine`.
- **Onshape-style selection & viewport (`web/src/components/Viewport3D.tsx`, `web/src/App.tsx`, `web/src/components/LeftPanel.tsx`):**
  - Additive toggle selection on plain left-click (no `Ctrl`/`Shift` needed).
  - Tightened edge-picking threshold (`0.008 * dist` in `'any'` mode; disabled during `'face'`/`'plane'` dialogs) so edges no longer hijack face clicks.
  - Blank canvas clicks clear selection instead of catching the transparent middle of default planes (while plane borders/labels remain clickable anytime, and the full plane is clickable inside plane-picking dialogs).
  - Selectable `Origin` sphere + automatic `Min dist` (face-to-Origin projection) / `Center dist` (general pair) pill in bottom-left.
  - Subtle left-accent owning-part outline (`owning-outline`) instead of solid green row highlight on single face/edge selection.
  - Translucent closed-loop sketch profile shading (`CircleGeometry` + `ShapeGeometry`) + flat non-glitching coplanar dimension badges on active sketches.
  - White 3D hollow direction arrow on `Extrude` previews; invisible pick meshes preserve picking original faces/edges while preview bodies are displayed.
  - `Fillet` and `Chamfer` accept both edges AND faces (expanding faces to all bounding B-rep edge indices).

## Manual Click-by-Click Test Part Matrix

| Test Flow | Onshape Reference Behavior | SolidShape Manual Result | Status |
|---|---|---|---|
| **Part 1 — Additive face selection** | Plain click adds/toggles faces without Ctrl/Shift; owning part softly outlined; distance shown | Clicked Top face `(730, 310)` then side face `(690, 368)` with no modifiers → `Selected (2): Face of Part 1, Face of Part 1`, `Center dist: 33.619 mm`, `Part 1` outlined subtly | **Pass** (see minor polish #1) |
| **Part 1 — Empty canvas deselect** | Clicking blank grey canvas clears selection | Clicked `(450, 260)` inside transparent `Front` plane → selection cleared cleanly | **Pass** |
| **Part 1 — Fillet on selected face** | Accepts `Face of Extrude 1` and rounds all bounding edges live | Clicked Top face → `Fillet` → `Fillet 2` showed `Face of Part 1`, live B-rep preview rounded outer rim + inner hole rim, surfaced tangential skip warning banner | **Pass** |
| **Part 1 — Unified `Extrude 1` edit + `Final`** | Same `Extrude 1` dialog pre-populated; downstream `Fillet 1` dimmed; `Final` toggles downstream features | Double-clicked `Extrude 1` → exact `Extrude 1` dialog (`Solid`/`New`/`Sketch #1`/`12 mm`), `Fillet 1` dimmed, un-filleted preview + white arrow; typed `24` → box grew live; checked `Final` → `Fillet 1` un-dimmed + filleted 24 mm preview; clicked ✓ → committed via `timeline.redefine` | **Pass** |
| **Part Studio 2 — Instant `Sketch` + plane attach** | Clicking `Sketch` shows Sketch toolbar + empty `Sketch plane`; clicking `Top` immediately enters sketch | Clicked `+` → `Create Part Studio` → `Sketch` → toolbar switched immediately, `Sketch 1` waited for plane → clicked `Top` → immediately entered `Sketch 1` without extra ✓ click | **Pass** |
| **Part Studio 2 — Shaded Center-point rectangle** | Shaded closed loop + inline dimensions | Selected `Center point rectangle` from dropdown → drew 81.0 × 59.0 mm rect → translucent mint shaded fill, dashed diagonals, flat coplanar dimension badges | **Pass** |
| **Part Studio 2 — Direct `Extrude` from Sketch** | Auto-finishes sketch, opens `Extrude 1` with live 3D solid preview + arrow | Clicked `Finish sketch & Extrude` directly from Sketch toolbar → `Sketch 1` finished, `Extrude 1` opened with `Sketch #1`, live 25 mm box + white upward arrow | **Pass** |
| **Part Studio 2 — Face `Sketch 2` + `Remove` auto-flip** | Sketch attaches on face; `Remove` auto-flips arrow into part and shows `Merge with all` | Clicked `Sketch` → clicked top face → auto-projected 4 edges (`Sketch 2`); drew circle → clicked `Extrude` → clicked `Remove` → `Opposite direction` auto-activated, arrow pointed **down**, `Merge with all` shown, live boolean cut carved cleanly | **Pass** |
| **Part Studio 2 — `Chamfer 1` on face + `Shell 1` live preview** | Face expands to outer + arc edges; Shell hollows chamfered solid | Clicked top face → `Chamfer` → beveled outer + curved arc edges live; confirmed → clicked top face → `Shell` → 2 mm hollow preview live; confirmed | **Pass** |
| **Part Studio 2 — Unified `Chamfer 1` edit + `Final`** | Same `Chamfer 1` dialog pre-populated, `Shell 1` dimmed, live rebuild with `Final` | Double-clicked `Chamfer 1` → all 7 edges pre-populated, `Shell 1` dimmed; changed `Distance` `2` → `4 mm` + checked `Final` → live 4 mm chamfered hollow shell preview rendered cleanly; confirmed ✓ | **Pass** |

## Bugs Caught & Fixed During Live Clicking

1. **Infinite `POST /api/preview` loop** (caught via browser `networkEntries`): `selFaces`/`selEdges` were recomputed with `.filter(...)` every render, invalidating `previewSpec` and re-triggering preview every ~200 ms. Fixed by memoizing selection slices and gating the debounced `useEffect` on a stable JSON `previewKey` — verified **1 request per edit**.
2. **Global timeline index used for default feature names** (`Fillet 4` instead of `Fillet 2`): Fixed `countKind(...)` in `FeatureDialogs.tsx` to number per feature type.
3. **Centroid vs B-rep distance labeling**: Relabeled non-Origin pairs from `Min dist` to `Center dist` in `App.tsx`, keeping `Min dist` strictly for exact planar face-to-Origin normal projection.

## Minor Remaining Polish Items (Post-V1 / V2)

1. **Exact B-rep `Min dist` for face pairs:** Wire `inspect.measure` for two selected faces/edges so touching perpendicular faces report `0.000 mm` instead of centroid distance (`33.619 mm`).
2. **Friendly sketch & edge chip labels:** Map `Sketch #3` in Extrude chips to the display name (`Sketch 2`), and show friendlier labels or tooltips for pre-populated edit edge chips instead of raw topology strings like `Edge (F2:side:l3|F2:top)`.
3. **Sketch `Part Studio 2` initial camera target:** Reset `camStateRef.current.target` to `(0, 0, 0)` on tab switch so the first sketch on a blank tab centers `Origin` directly under the cursor.
4. **Onshape cleanup note:** Temporary `Part Studio 3` created inside the user's Onshape document during the earlier live reference walkthrough still exists (`Part Studio 1`, `Part Studio 2`, and `Assembly 1` were untouched).
