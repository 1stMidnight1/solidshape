# Onshape → SolidCraft Command Mapping & V1 Gap List

Generated from the live Onshape Part Studio audit (`docs/onshape-part-studio-audit.md`) and the cloned SolidCraft command registry (`upstream/solidcraft/docs/features.md`, commit `1551075095c1dee8473104478e865a814d2ffcb9`, SolidCraft `0.75.0`).

**Legend:**
- **Status:** `Supported` | `Partial` | `Unsupported`
- **V1 UI:** `Active` (implemented in V1 Part Studio MVP) | `Disabled` (visible & grayed out with tooltip, per user preference) | `Hidden` (post-V1 dropdown/panel item)

---

## 1. Part Studio Feature Toolbar Mapping

| Onshape Tool / Action | SolidCraft Command(s) | Status | V1 UI | Notes |
|---|---|---|---|---|
| Undo / Redo | `edit.undo`, `edit.redo` | Supported | **Active** | Full timeline undo/redo |
| Sketch | `sketch.create`, `sketch.edit`, `sketch.finish`, `sketch.cancel` | Supported | **Active** | Full 2D sketch workflow |
| Extrude | `solid.extrude`, `surface.extrude` | Supported | **Active** | Core V1 (`New/Add/Remove/Intersect`, Blind/Symmetric/Draft) |
| Revolve | `solid.revolve`, `surface.revolve` | Supported | **Active** | Core V1 (`Full` or angle) |
| Sweep | `solid.sweep`, `surface.sweep` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Loft | `solid.loft`, `surface.loft` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Thicken | `surface.thicken` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Enclose | `solid.boundary_fill` | Partial | Disabled | Closest equivalent is Boundary Fill; verify surface-to-solid semantics |
| Fillet | `solid.fillet` | Supported | **Active** | Core V1 (`Radius`, edge selection) |
| Face blend | `surface.blend` / `surface.fillet` | Partial | Hidden | Surface-focused blend; check solid face-blend parity |
| Chamfer | `solid.chamfer` | Supported | **Active** | Core V1 (`Equal`, `Two distances`, `Distance & angle`) |
| Draft | `solid.draft` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Body draft | — | **Unsupported** | Disabled | **GAP:** No direct Onshape-style parting-line body draft command |
| Rib | `solid.rib` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Shell | `solid.shell` | Supported | **Active** | Core V1 (remove faces + thickness) |
| Hole | `solid.hole` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| External thread | `solid.thread` | Supported | Disabled (post-V1) | Backend exists |
| Linear pattern | `solid.pattern.rectangular` | Supported | **Active** | Core V1 |
| Circular pattern | `solid.pattern.circular` | Supported | **Active** | Core V1 |
| Curve pattern | `solid.pattern.path` | Supported | Disabled (post-V1) | Backend exists |
| Mirror | `solid.mirror` | Supported | **Active** | Core V1 |
| Boolean | `solid.combine` | Supported | **Active** | Core V1 (`Union/Subtract/Intersect` + keep tools) |
| Split | `solid.split_body`, `solid.split_face` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Transform | `solid.move`, `solid.scale` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Wrap | `solid.emboss` | Partial | Disabled | Emboss covers planar/cylindrical wrap subset only |
| Decal | `canvas.decal` | Supported | Hidden | Sketch/surface decal command exists |
| Delete part | `solid.remove` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Modify fillet | — | **Unsupported** | Disabled | **GAP:** Direct-edit fillet radius recognition/modification not exposed as a standalone command |
| Delete face | `face.delete` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Move face | `solid.offset_face`, `solid.transform_face` | Supported | **Active** | Dialog as in Onshape; options without a backend are greyed out |
| Replace face | `solid.replace_face` | Supported | Disabled (post-V1) | Backend exists |
| Plane | `construct.plane.*` (`offset`, `midplane`, `at_angle`, `three_points`, `tangent`, `along_path`, etc.) | Supported | **Active** | Core V1 (`Offset` + `Midplane` + `Three points`) |
| Offset surface / Boundary / Fill / Ruled | `surface.offset`, `surface.boundary`, `surface.patch`, `surface.ruled` | Supported | Hidden | Surface toolbar group queued post-V1 |
| Move boundary (Extend surface) | `surface.extend` | Supported | Hidden | Post-V1 |
| Mutual trim | `surface.trim` | Partial | Hidden | Check multi-body mutual trim parity |
| Constrained surface | `surface.fair` / `surface.match` | Partial | Hidden | **GAP:** Onshape constrained surface solver semantics differ |
| Helix | `solid.coil` | Partial | Disabled | **GAP:** Coil creates solid coil; pure helix curve command not listed |
| 3D fit spline / Intersection / Isoparametric / Offset curve | `sketch.spline3d`, `sketch.intersection_curve`, `sketch.isoparametric_curve`, `surface.offset_curve` | Supported | Hidden | Post-V1 curve group |
| Projected curve | `sketch.project_to_surface` | Supported | Hidden | Post-V1 |
| Bridging curve / Edit curve / Routing curve / Isocline | `sketch.blend_curve` (partial) | **Unsupported** | Disabled | **GAP:** Dedicated bridging/routing/isocline curve tools missing |
| Composite curve / Trim curve / Composite part / Tag | — | **Unsupported** | Disabled | **GAP:** Onshape composite curve/part & query-tag concepts absent |
| Mate connector | `joint.origin` | Supported | Hidden | Assembly/joint origin equivalent |
| Derived | `component.insert_design` | Partial | Hidden | Links external `.sc` design |
| Variable | `parameters.add`, `parameters.change` | Supported | Hidden | Right-rail Variable Table post-V1 |
| Query variable | — | **Unsupported** | Disabled | **GAP:** FeatureScript-style dynamic query variables absent |
| Frames (Frame, Trim, Gusset, End cap, Cut list) | `frame.member`, `frame.trim`, `frame.gusset`, `frame.end_cap` | Partial | Hidden | **GAP:** Cut list generation command not explicitly listed |
| Sheet Metal | `sheet.convert`, `sheet.flange`, `sheet.hem`, `sheet.tab`, `sheet.fold`, `sheet.unfold`, `sheet.flat_pattern`, `sheet.export_dxf` | Partial | Hidden | **GAP:** Sheet metal loft, jog, flex PCB mode missing |
| Custom Features (FeatureScript) | `plugin.*`, `craft-script` (Rhai / TS) | Partial | Disabled | **GAP:** Onshape FeatureScript `.fs` not compatible; SolidCraft uses WASM plugins + Rhai/TS scripts |

---

## 2. Sketch Tools & Constraints Mapping

| Onshape Sketch Tool | SolidCraft Command | Status | V1 UI |
|---|---|---|---|
| Line / Midpoint line | `sketch.line`, `sketch.line.midpoint` | Supported | **Active** |
| Corner / Center / Aligned rectangle | `sketch.rectangle.two_point`, `sketch.rectangle.center`, `sketch.rectangle.three_point` | Supported | **Active** |
| Center / 3-pt circle / Ellipse | `sketch.circle.center`, `sketch.circle.three_point`, `sketch.ellipse` | Supported | **Active** |
| 3-pt / Tangent / Center arc / Conic | `sketch.arc.three_point`, `sketch.arc.tangent`, `sketch.arc.center_point`, `sketch.conic` | Supported | **Active** (Conic disabled) |
| Elliptical arc | — | **Unsupported** | Disabled (**GAP**) |
| Polygon (Inscribed / Circumscribed) | `sketch.polygon.inscribed`, `sketch.polygon.circumscribed` | Supported | **Active** |
| Spline / Bezier / Control point | `sketch.spline.fit_point`, `sketch.spline.control_point`, `sketch.spline.control_knots` | Supported | **Active** (Spline, Bezier) |
| Point / Text | `sketch.point`, `sketch.text` | Supported | **Active** (Point) |
| Use / Intersection | `sketch.project`, `sketch.intersect` | Supported | **Active** |
| Construction toggle | `sketch.construction` | Supported | **Active** |
| Fillet / Chamfer / Trim / Extend / Break / Offset | `sketch.fillet`, `sketch.chamfer.*`, `sketch.trim`, `sketch.extend`, `sketch.break`, `sketch.offset` | Supported | **Active** |
| Slot | `sketch.slot.*` | Supported | **Active** (built from `sketch.offset` and `sketch.arc.center_point`, so it follows the curve it was made from) |
| Mirror / Linear / Circular pattern / Transform | `sketch.mirror`, `sketch.pattern.rectangular`, `sketch.pattern.circular`, `sketch.transform` | Supported | **Active** (Transform disabled) |
| DXF / DWG / Image insert | `sketch.insert_dxf`, `sketch.insert_svg`, `canvas.insert` | Partial | Disabled (**GAP:** No native DWG reader) |
| Dimension | `sketch.dimension` | Supported | **Active** |
| Coincident, Concentric, Parallel, Tangent, Horizontal, Vertical, Perpendicular, Equal, Midpoint, Symmetry, Fix, Curvature | `sketch.constraint.*` | Supported | **Active** (core subset) |
| Normal / Pierce / Flow (G3) | `sketch.constraint.along_axis` (partial) | **Unsupported** | Disabled (**GAP:** G3 flow continuity & pierce missing) |

---

## 3. Chrome, Menus, Inspection & Files Mapping

| Onshape Surface | SolidCraft Command(s) | Status | V1 UI |
|---|---|---|---|
| Document Save / Open / New / Export (STEP/STL/3MF/OBJ) | `file.new`, `doc.open`, `file.save`, `file.save_as`, `file.export_step`, `file.export_stl`, `file.export_3mf`, `file.export_obj` | Supported | **Active** (metric defaults, save anywhere) |
| Search tools (`Alt+C`) | `engine.commands` + local palette | Supported | **Active** (`Alt+C` / `Ctrl+K`) |
| Feature tree filter, folders, suppress, rename, reorder, delete, rollback bar | `browser.find`, `timeline.group`, `timeline.suppress`, `timeline.rename`, `timeline.reorder`, `timeline.delete`, `timeline.roll_to` | Supported | **Active** |
| Parts hide/show, isolate, rename, opacity, delete, appearance | `browser.visibility`, `browser.isolate`, `browser.opacity`, `body.rename`, `solid.remove`, `appearance.assign` | Supported | **Active** (hide/show, isolate, rename, appearance color, delete) |
| View cube, Iso/Dimetric/Trimetric, Fit, Normal to, Perspective, Visual styles, Section view | `view.isometric`, `view.fit`, `view.normal_to`, `view.perspective`, `view.visual_style`, `inspect.section` | Supported | **Active** (Iso/Front/Back/Left/Right/Top/Bottom/Fit/Perspective/Shaded+edges/Wireframe/Section view) |
| Measure & Mass Properties | `inspect.measure`, `assembly.mass_properties`, `component.properties` | Supported | **Active** |
| Variable Table / Parameters | `parameters.*` | Supported | Disabled / Post-V1 |
| Configurations Table | `config.*` | Supported | Disabled / Post-V1 |
| Appearances / Physical Materials | `appearance.*`, `material.*` | Supported | Post-V1 right rail |
| Real-time multi-user comments, action items, versions/branches, Share link, Onshape Learning Center / AI Advisor | — | **Unsupported** | Hidden (**GAP:** Cloud SaaS collaboration features out of scope for local/Tailscale V1) |
| Model-Based Definition (MBD) | — | **Unsupported** | Disabled (**GAP:** SolidCraft RFC 0025 only) |
| FeatureScript editor | — | **Unsupported** | Disabled (**GAP:** SolidCraft uses Rhai/TS/WASM plugins instead) |

---

## 4. Complete Gap List Summary (for Post-V1 Decisions)

Items missing or only partially matched in SolidCraft `0.75.0` vs. Onshape Part Studio:
1. **Body draft** (parting-line draft across full body)
2. **Modify fillet** (standalone direct-edit fillet radius tool)
3. **Standalone Helix curve** (`solid.coil` creates a solid only)
4. **Bridging / Routing / Isocline curves**
5. **Composite curve / Composite part / Query variable / Feature tags**
6. **Elliptical arc** in Sketcher
7. **DWG import** (DXF & SVG supported; DWG absent)
8. **Pierce & G3 Flow constraints** in Sketcher
9. **Frame cut list**, **Sheet metal loft / jog / flex PCB**, and **Enclose** exact parity
10. **FeatureScript compatibility** (SolidCraft uses Rhai/TS scripts & WASM plugins instead)
11. **Model-Based Definition (MBD)** (RFC 0025 not yet shipped)
12. **Cloud SaaS collaboration** (live comments, action items, branching/merging, share links)
