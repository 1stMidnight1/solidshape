# Onshape tools and the SolidCraft commands behind them

Every tool of Onshape's Part Studio, what SolidShape runs for it, and what SolidCraft 0.76.0 cannot do.
What is missing does not show in the app; [left-out.md](left-out.md) lists it.

## Part tools

| Onshape tool | SolidCraft command | Notes |
|---|---|---|
| Undo / Redo | `edit.undo`, `edit.redo` | Steps that belong together are undone together. Where the engine knows no more steps, the version history has them |
| Sketch | `sketch.create`, `sketch.edit`, `sketch.finish`, `sketch.cancel` | On a plane or a flat face |
| Extrude, Revolve, Sweep, Loft | `solid.*` and `surface.*` | Solid, surface and thin; new, add, remove, intersect |
| Thicken | `surface.thicken` | |
| Enclose | `surface.stitch`, or `solid.box` cut down with `solid.split_body` | Also with planes and flat faces |
| Fillet | `solid.fillet` | Edge and full round, asymmetric, variable |
| Face blend | `solid.fillet`, `solid.chamfer` between two faces; `surface.fillet`, `surface.chamfer` between surfaces | |
| Chamfer, Draft, Rib, Shell | `solid.*` | |
| Body draft | `solid.parting_draft` | |
| Hole | `solid.hole` | Drilled, clearance and tapped, metric and inch, pipe taps, thread classes |
| External thread | `solid.thread` | Noted or cut |
| Linear, circular, curve pattern, Mirror | `solid.pattern.*`, `solid.mirror` | Parts, features and faces; skipped instances |
| Boolean, Split | `solid.combine`, `solid.split_body`, `solid.split_face` | |
| Transform | `solid.move`, `solid.scale` | All seven ways |
| Wrap | `solid.emboss` | |
| Decal | `canvas.decal` | |
| Delete part | `solid.remove` | |
| Modify fillet, Delete, Move, Replace face | `face.delete`, `solid.offset_face`, `solid.transform_face`, `solid.replace_face` | |
| Plane | `construct.plane.*` | All eight ways |
| Offset, Boundary, Ruled surface, Fill, Move boundary, Mutual trim | `surface.*` | |
| Helix, 3D fit spline, Projected, Bridging, Composite, Intersection, Trim, Isocline, Offset, Isoparametric, Routing curve | a sketch in space (`sketch.create3d`, `sketch.spline3d`, …) | |
| Mate connector | a sketch in space | |
| Variable | `parameters.*` | `#name` works in every number field |
| Frame, Frame trim, Gusset, End cap | `frame.*` | |
| Sheet metal model, Flange, Hem, Tab, Bend, Jog | `sheet.*` | |
| Corner break | `solid.fillet`, `solid.chamfer` on the corners of the sheet | The part still unfolds |
| Derived | `component.insert_design`, `component.relink` | Whole Part Studios, or chosen parts: a copy without the others (`solid.remove`) |
| Configurations | `config.*` | |
| Assign material | `material.*` | Also your own materials |
| Composite part, Variable Studio | worked out by SolidShape | |
| Convert mesh, Reduce mesh (not in Onshape) | `mesh.convert`, `mesh.reduce` | Changed with `timeline.edit`, as the engine does not redefine them. Up to 200,000 triangles can be converted |
| Section stack (not in Onshape) | `mesh.section_stack` | Becomes a folder of ordinary sketches and extrudes |

Features that SolidShape works out from picked geometry (curves in space, Transform, Move face, planes and
others) are worked out again when something earlier in the list changes.

## Sketch tools

| Onshape tool | SolidCraft command |
|---|---|
| Line, Midpoint line | `sketch.line`, `sketch.line.midpoint` |
| Rectangles, circles, ellipse, arcs, conic, polygons, point | `sketch.rectangle.*`, `sketch.circle.*`, `sketch.ellipse`, `sketch.arc.*`, `sketch.conic`, `sketch.polygon.*`, `sketch.point` |
| Elliptical arc | a weighted spline |
| Spline, Bezier, Spline point, Spline control point | `sketch.spline.*` |
| Text | `sketch.text` |
| Use, Intersection | `sketch.project`, `sketch.intersect` |
| Mesh section (not in Onshape) | `sketch.fit_curves_to_section` |
| Construction | `sketch.construction` |
| Fillet, Chamfer, Trim, Extend, Split, Offset | `sketch.fillet`, `sketch.chamfer.*`, `sketch.trim`, `sketch.extend`, `sketch.break`, `sketch.offset` |
| Slot | `sketch.offset` and `sketch.arc.center_point`, so it follows the curve it was made from |
| Mirror, patterns, Transform | `sketch.mirror`, `sketch.pattern.*`, `sketch.transform` |
| Insert DXF, SVG, image | `sketch.insert_dxf`, `sketch.insert_svg`, `canvas.insert` |
| Dimension | `sketch.dimension` |
| All constraints but Flow | `sketch.constraint.*` |
| Profile inspector, Constraint manager, Final | worked out by SolidShape |

## Assemblies

| Tool | SolidCraft command |
|---|---|
| Insert, Duplicate, Ground | `component.insert_design`, `occurrence.copy`, `occurrence.ground` |
| Drag a part | `occurrence.drag`, or `joint.reach` when joints hold it |
| Joints, their limits and Move | `joint.create`, `joint.edit`, `joint.limits`, `joint.drive` |
| Rigid group | `joint.rigid_group` |
| Gear, Rack and pinion, Screw, Motion link | `joint.gear`, `joint.rack_pinion`, `joint.screw`, `joint.motion_link` |
| Bill of materials | `assembly.bom` |
| Interference detection | `inspect.interference` |

## Drawings

| Tool | SolidCraft command |
|---|---|
| Create drawing | `drawing.create` in a copy of the Part Studio; for an assembly after `component.insert_design` |
| Model dimensions | `drawing.dimension.from_model`, and `drawing.dimension.add` for those it cannot place |
| Geometric tolerance, Datum | `drawing.gdt.*`, `drawing.gdt.datum.*` |
| Surface finish | `drawing.symbol.define`, `drawing.symbol.place` |
| Insert, Projected, Auxiliary, Section, Detail view | `drawing.view.base`, `.projected`, `.auxiliary`, `.section`, `.detail` |
| Edit view | `drawing.view.edit` |
| Dimension | `drawing.scene.line` finds what was clicked, `drawing.dimension.add` measures it |
| Text, tolerance and type of a dimension | `drawing.dimension.edit` |
| Note, Center mark, Center line, Balloon | `drawing.note.add`, `drawing.center_mark.add`, `drawing.center_line.between`, `drawing.balloon.add` |
| Parts list | `drawing.table.add` |
| Move, Delete | `drawing.object.move`, `selection.delete` |
| Sheets, title block, projection | `drawing.sheet.add`, `drawing.sheet.set`, `drawing.set` |
| Export | `drawing.export` |

## Not possible with SolidCraft 0.76.0

1. Custom features (FeatureScript); SolidCraft has its own scripts and plugins instead
2. DWG files (DXF and SVG work)
3. The Flow (G3) constraint
4. Constrained surface and Edit curve
5. PEM hardware in the hole dialog
6. Model-based definition
7. Cloud collaboration: comments, sharing, branches

## Not built yet

SolidCraft has these or something close: Query variable, Tag, Cut list, and in sheet metal Form, Loft, Make joint, Corner and Bend relief.
