# Onshape Part Studio UI Audit

Status: **COMPLETED (2026-12-27)** — Audited live against logged-in dark-mode Onshape Part Studio (`1440×900` & `1034×1024`). Zero modifications made to the user's document; every dialog was canceled after inspection.

> **Branding rule:** Zero Onshape logos, wordmarks, trademarks, or proprietary icons are reused. `solidshape` uses original geometric SVG icons matching functional grouping and muscle memory.

## Reference Screenshots (local, git-ignored)

Saved in `docs/screenshots/`:
1. `01-part-studio-default.png` — Part Studio layout at `1034×1024`
2. `01-part-studio-1440x900.png` — Full Part Studio layout at `1440×900` (all toolbar buttons visible)
3. `02-toolbar-dropdown-thicken.png` — Split-button dropdown styling (`Thicken / Enclose`)
4. `03-view-cube-menu.png` — View cube camera & display options dropdown
5. `04-feature-context-menu.png` — Feature list item right-click context menu
6. `05-dialog-extrude.png` — Populated `Extrude 1` dialog (`220px` wide, orange viewport highlight, preview slider)
7. `06-sketch-mode.png` — Active `Sketch 1` editing mode (full Sketch toolbar + dimensions + dialog)
8. `07-dialog-fillet.png` — Populated `Fillet 1` dialog

---

## 1. Shell & Chrome

### Top Document Bar (`40px`, `#1c1c1c`)
- **Left:** Neutral brand mark (replaces Onshape logo) → Hamburger document menu (`☰`) → Document title (inline-editable) + Branch badge (`Main`) → Document links / status icon
- **Right:** Quick tools/search → Action/notifications/help slots (simplified in SolidShape for single-user local/Tailscale use) → **Share / Export** solid blue button (`#1651b0`) → Settings / User indicator
- **Hamburger Menu items:**
  - `Rename document`
  - `Move to…`
  - `Document details…`
  - `Restore deleted workspaces…`
  - `Copy workspace…`
  - `Update workspace…`
  - `Workspace units…` *(SolidShape defaults to metric `mm`, `deg`, `g`)*
  - `Workspace properties…`
  - `Switch to view only mode`
  - `Print…`
  - `Close document`

### Far-Left Vertical Icon Strip (`40px`)
Icons top-to-bottom (observed SVG IDs):
1. Versions & History (`versions-history-panel`)
2. Create Version (`create-version-button`)
3. Comments (`comments-panel`)
4. Notes (`notes-panel`)
5. Performance / Regeneration (`performance-panel`)
6. Advisor / Assistant (`onshape-ai-advisor-button`)
7. Action Items (`action-items`)
- **Bottom:** Tab Manager (`tab-manager`)

### Left Panel (`200px` default, resizable, collapsible)
- Filter bar: Funnel filter button + `Filter by name or type` input
- Header row: `Features (N)` + **New Folder** button + **Pause regen / Rollback** icon + **Regeneration timer** icon
- Tree rows (`26px` tall):
  - `Default geometry` collapsible folder: `Origin`, `Top`, `Front`, `Right` (each with hover eye visibility toggle)
  - Sequential feature history items (icon + name; grayed when hidden/suppressed)
  - Horizontal **rollback bar** draggable between features
- Horizontal splitter → **Parts (N)** collapsible folder (plus Surfaces / Curves / Composite parts when present)
- Collapse handle floating on vertical right border

### Right-Edge Vertical Tool Rail (`32px`)
1. Appearances (`appearances-button`)
2. Configuration table (`configuration-table-button`)
3. Custom feature/script table (`featurescript-table-button`)
4. Model-based definition (`model-based-definition`)
5. Variable table (`variable-table-button`)
*(Proprietary third-party app icon excluded.)*

### Bottom Tab Bar (`30px`, `#555555` strip)
- `+` Insert new tab button
- Tab items (`~200px` wide; active tab `#333333` with `#3e94ff` bottom accent bar)

### Bottom-Right Quick Inspect Pills (`30×30px`)
- Measure (`measure-button`)
- Curve/Surface Diagnostics (`curve-surface-diagnostic-button`)
- Mass Properties (`mass-properties`)

---

## 2. Part Studio Feature Toolbar (`36px`, left to right)

| Group | Primary Button (`command-id`) | Split Dropdown Items |
|---|---|---|
| History | `UNDO_A_CHANGE`, `REDO_A_CHANGE` | — |
| Sketch | `newSketch` (icon + label `Sketch`) | — |
| Create | `extrude`, `revolve`, `sweep`, `loft`, `thicken` (`▾`) | `Thicken`, `Enclose` |
| Modify Edges / Faces | `fillet` (`▾`) | `Fillet (Shift+F)`, `Face blend` |
| | `chamfer` | — |
| | `draft` (`▾`) | `Draft`, `Body draft` |
| | `rib`, `shell`, `hole`, `externalThread` | — |
| Pattern / Mirror | `linearPattern` (`▾`) | `Linear pattern`, `Circular pattern`, `Curve pattern` |
| | `mirror` | — |
| Combine / Split / Move | `booleanBodies`, `splitPart`, `transform` (`▾`) | `Transform`, `Wrap`, `Decal` |
| | `deleteBodies` | — |
| Direct Editing | `modifyFillet` (`▾`) | `Modify fillet`, `Delete face`, `Move face`, `Replace face` |
| Construction, Surface, Curves & Misc | `cPlane` (`▾`) | `Plane`, `Offset surface`, `Boundary surface`, `Fill`, `Move boundary`, `Ruled surface`, `Mutual trim`, `Constrained surface`, `Helix`, `3D fit spline`, `Projected curve`, `Bridging curve`, `Composite curve`, `Intersection curve`, `Trim curve`, `Isocline`, `Offset curve`, `Isoparametric curve`, `Edit curve`, `Routing curve`, `Mate connector (Ctrl+M)`, `Derived`, `Variable`, `Query variable`, `Composite part`, `Tag` |
| Frames / Weldments | `frame` (`▾`) | `Frame`, `Frame trim`, `Gusset`, `End cap`, `Cut list` |
| Sheet Metal | `sheetMetalStart` (`▾`) | `Sheet metal model`, `Flange`, `Hem`, `Tab`, `Bend`, `Jog`, `Form`, `Sheet metal loft`, `Make joint`, `Corner`, `Bend relief`, `Corner break`, `Finish sheet metal model`, `Flex PCB model`, `Finish flex PCB model` |
| Custom Features | `USER_FEATURES` (`▾`) | *(User-installed custom features)* |
| Right Side | `Search tools… alt/⌥ c` button | Live command palette |

---

## 3. Sketch Mode Toolbar (when editing/creating a sketch)

| Primary Tool (`command-id`) | Split Dropdown Items (with shortcut) |
|---|---|
| `UNDO_A_CHANGE`, `REDO_A_CHANGE` | — |
| Quick 3D exits: `extrude`, `revolve` | — |
| `LINESEGMENT` (`▾`) | `Line (L)`, `Midpoint line` |
| `RECTANGLE_TWO_CORNERS` (`▾`) | `Corner rectangle (G)`, `Center point rectangle (R)`, `Aligned rectangle` |
| `CIRCLE_CENTER_RADIUS` (`▾`) | `Center point circle (C)`, `3 point circle`, `Ellipse` |
| `ARC_START_END_RADIUS` (`▾`) | `3 point arc (A)`, `Tangent arc`, `Center point arc`, `Elliptical arc`, `Conic` |
| `INSCRIBED_POLYGON` (`▾`) | `Inscribed polygon`, `Circumscribed polygon` |
| `SPLINE` (`▾`) | `Spline`, `Bezier`, `Spline control point` |
| `POINT`, `TEXT_RECTANGLE_TWO_CORNERS` | — |
| `USE` (`▾`) | `Use (U)`, `Intersection` |
| `TOGGLE_CONSTRUCTION` | — |
| `FILLET` (`▾`) | `Fillet (Shift+F)`, `Chamfer` |
| `TRIM` (`▾`) | `Trim (M)`, `Extend (X)`, `Split` |
| `OFFSET` (`▾`) | `Offset (O)`, `Slot` |
| `SKETCHMIRROR` | — |
| `SKETCHLPATTERN` (`▾`) | `Linear pattern`, `Circular pattern`, `Transform` |
| `INSERT_DXFDWG` (`▾`) | `Insert DXF or DWG`, `Insert image` |
| `DIMENSION` | — |
| `COINCIDENT` (`▾` — Constraints) | `Coincident (I)`, `Concentric (Shift+O)`, `Parallel (B)`, `Tangent (T)`, `Horizontal (H)`, `Vertical (V)`, `Perpendicular (Shift+L)`, `Equal (E)`, `Midpoint (Shift+M)`, `Normal (Shift+K)`, `Pierce (Shift+G)`, `Symmetric (Shift+Q)`, `Fix (Shift+J)`, `Curvature (Shift+U)`, `Flow` |

---

## 4. View Cube Dropdown & Context Menus

### View Cube Menu (`▾` below view cube)
- `Isometric`, `Dimetric`, `Trimetric`
- `Graphics preferences…`, `Named views…`
- `Previous view`, `Zoom to fit`, `Zoom to window`
- `Perspective view`
- `Orient normal to sketch on edit`
- `Shaded with edges ▸`, `Hidden edges removed ▸`, `Tangent edges visible ▸`
- `View in high quality`, `Highlight boundary edges`
- `Section view…`

### Feature List Item Right-Click Menu (`Extrude 1`)
`Rename`, `Edit…`, `Edit Sketch 1…`, `Show dimensions`, `Add selection to folder…`, `Suppress`, `Dynamic suppression`, `Add comment`, `Zoom to selection`, `Show dependencies…`, `Roll to here`, `Add appearance to feature…`, `Delete`

### Part Item Right-Click Menu (`Part 1`)
`Rename`, `Properties…`, `Assign material…`, `Edit appearance…`, `Copy here…`, `Copy Part 1`, `Create Drawing of Part 1…`, `Export…`, `Hide`, `Isolate…`, `Make transparent…`, `Add comment`, `Zoom to selection`, `Delete…`

---

## 5. Feature Dialog Anatomy & All 18 Audited Dialogs

**Shared anatomy (observed across all dialogs):**
- Fixed width **`220px`**, default position `(leftPanelWidth + 6px, 79px)`, draggable, shadow `0 5px 10px rgba(0,0,0,0.4)`.
- **Header bar:** Editable feature name on left, green square checkmark confirm (`#009400`) + red X cancel (`#bd3039`) on right.
- **Underline tabs:** e.g., `Solid | Surface | Thin` (`#3e94ff` bottom indicator on active tab).
- **Segmented toggle:** e.g., `New | Add | Remove | Intersect`.
- **Selection box:** Blue border (`#3e94ff`) when active/focused, list of selected entity chips with individual `×` clear buttons.
- **Numeric input:** Inline label on left, right-aligned value + unit suffix (`65 mm`, `0.5 mm`, `75 deg`), crisp bottom border underline, direction flip arrow icon beside end-type/depth.
- **Footer:** Preview opacity slider + `Final` preview toggle button + `?` help button.

| Dialog | Default Size | Fields / Controls Observed |
|---|---|---|
| **Sketch** | `220×218` | Sketch plane box, `Disable imprinting`, `Show constraints`, `Show expressions`, `Show errors`, `Final` |
| **Extrude** | `220×328` | `Solid/Surface/Thin`, `New/Add/Remove/Intersect`, Faces & sketch regions, End type (`Blind`), `Depth` (`65 mm`), `Direction` flip, `Starting offset`, `Symmetric`, `Draft`, `Final` |
| **Revolve** | `220×204` | `Solid/Surface/Thin`, `New/Add/Remove/Intersect`, Faces & sketch regions, `Revolve axis`, `Full revolve` |
| **Sweep** | `220×286` | `Solid/Surface/Thin`, `New/Add/Remove/Intersect`, Faces & sketch regions, `Sweep path`, `Extend to full path`, `Profile control` (`None`), `Twist`, `Scale` |
| **Loft** | `220×380` | `Solid/Surface/Thin`, `New/Add/Remove/Intersect`, `Profiles`, `End conditions` (Start/End `None`), `Guides and continuity`, `Path`, `Connections`, `Show isocurves` |
| **Thicken** | `220×224` | `New/Add/Remove/Intersect`, Faces & surfaces, `Mid plane`, `Thickness 1` (`5 mm`), `Thickness 2` (`0 mm`), `Keep tools` |
| **Fillet** | `220×383` | `Edge/Full round`, `Entities to fillet`, `Tangent propagation`, `Measurement` (`Radius`), `Control` (`Distance`), `Radius` (`0.5 mm`/`1.5 mm`), `Asymmetric`, `Partial fillet`, `Variable fillet`, `Allow edge overflow`, `Smooth fillet corners`, `Final` |
| **Chamfer** | `220×282` | `Entities to chamfer`, `Measurement` (`Offset`), `Chamfer type` (`Two distances`), `Distance 1` (`5 mm`), `Distance 2` (`5 mm`), `Direction overrides`, `Tangent propagation` |
| **Draft** | `220×229` | `Neutral plane/Parting line`, `Neutral plane`, `Entities to draft`, `Draft angle` (`75 deg`), `Tangent propagation`, `Reapply fillet` |
| **Rib** | `220×256` | `Sketch profiles`, `Parts`, `Thickness` (`2.5 mm`), `Parallel to sketch plane`, `Draft`, `Extend profiles to part`, `Merge ribs` |
| **Shell** | `220×143` | `Hollow`, `Faces to remove`, `Shell thickness` (`2.5 mm`) |
| **Hole** | `220×373` | `Inch/Metric`, `Simple/Counterbore/Countersink`, Sketch points, `Merge scope`, `Hole type` (`Drilled`), `Drill size`, `Start plane`, `Start from part`, `Termination` (`Blind`), angle (`118 deg`), defaults (`5 mm`, `12 mm`) |
| **External thread** | `220×294` | `Cylinder edges`, `Standard` (`ANSI`), `Size`, `Threads/inch`, `Blind`, `Length` (`10 mm`), `Add chamfer`, `Add undercut`, `Split face` |
| **Linear pattern** | `220×310` | `Part pattern`, `New/Add/Remove/Intersect`, `Entities to pattern`, `Direction`, `Distance` (`25 mm`), `Instance count` (`2`), `Centered`, `Second direction`, `Skip instances` |
| **Mirror** | `220×176` | `Part mirror`, `New/Add/Remove/Intersect`, `Entities to mirror`, `Mirror plane` |
| **Boolean** | `220×145` | `Union/Subtract/Intersect`, `Tools`, `Keep tools` |
| **Split** | `220×230` | `Part/Face`, Parts/surfaces/curves to split, `Entity to split with`, `Keep tools`, `Trim to face boundaries`, `Keep both sides` |
| **Transform** | `220×181` | Entities to transform/copy, Method (`Translate by line`), Line or points, `Copy part` |
| **Delete part** | `220×117` | `Delete composite parts`, `Entities to delete` |
| **Plane** | `220×171` | `Entities`, Method (`Offset`), `Offset distance` (`25 mm`), `Flip normal` |
