# Onshape Part Studio UI Audit

Status: **Waiting for login & Part Studio document**

This document tracks every UI region, menu, pop-up, and feature dialog inspected in the Part Studio preview session so we can recreate the layout and behavior faithfully on top of SolidCraft (using original/neutral icons and zero Onshape branding).

## 1. Shell & Chrome
- [ ] Top document bar (document title, version/history trigger, share/export/action areas — neutral branding)
- [ ] Feature toolbar (resting / Part Studio mode)
- [ ] Sketch toolbar (active when editing a sketch)
- [ ] Left panel: Feature list + Parts / Surfaces / Curves / Variables / Planes folders
- [ ] Right edge vertical tool rail (appearance, configurations, measure, section/properties, custom)
- [ ] Bottom tab bar (Part Studio tabs, `+` menu)
- [ ] Status / selection / units / measure readout bar
- [ ] View cube & camera menu dropdown

## 2. Popovers, Menus & Context Menus
- [ ] Toolbar overflow / split-button dropdowns
- [ ] View cube dropdown (Isometric, Trimetric, Dimetric, Section view, Translucent, Shaded with edges, etc.)
- [ ] Feature list item right-click menu (Edit, Rename, Suppress, Delete, Roll to here, etc.)
- [ ] Part list item right-click menu (Hide/Show, Isolate, Edit appearance, Assign material, Export, etc.)
- [ ] Graphics area right-click menu (empty space, face, edge, vertex, sketch entity)
- [ ] Document menu & Export dialog

## 3. Feature Dialogs (Part Studio)
- [ ] Sketch (plane selection, Show constraints, Disable imprinting, Solve/status)
- [ ] Extrude (Solid/Surface/Thin, New/Add/Remove/Intersect, Blind/Symmetric/Up to next/face/part/vertex/Through all, Draft, Second end position, Merge scope)
- [ ] Revolve
- [ ] Sweep
- [ ] Loft
- [ ] Thicken / Enclose / Fill
- [ ] Fillet
- [ ] Chamfer
- [ ] Shell
- [ ] Draft
- [ ] Hole
- [ ] Rib / Wrap / Decal (verify availability in SolidCraft)
- [ ] Boolean (Union / Subtract / Intersect)
- [ ] Split / Delete part / Delete face / Move face / Replace face / Offset face
- [ ] Transform (Translate, Rotate, Copy in place, Scale, etc.)
- [ ] Linear pattern / Circular pattern / Curve pattern
- [ ] Mirror
- [ ] Plane / Mate connector / Helix / Curves (3D fit spline, Projected, Composite, etc.)
- [ ] Variable / Variable table / Measure / Mass properties

## 4. Sketch Dialogs & Tool States
- [ ] Sketch entities (Line, Rectangles, Circles, Arcs, Polygon, Spline, Point, Text, Construction, Slot, Fillet, Trim/Extend/Offset/Mirror/Pattern)
- [ ] Sketch constraints dropdown & active constraint badges
- [ ] Dimension input pill & expression/variable autocomplete
- [ ] Dragging / snapping / inference visual feedback

## 5. Dialog Anatomy Spec (to capture per dialog)
For each dialog record:
- Exact title bar layout (pin, confirm check, cancel X, help icon, drag handle)
- Width, spacing, section dividers, collapse/expand behavior
- Toggle/segmented control styles (e.g., Solid/Surface/Thin, New/Add/Remove/Intersect)
- Selection box style (active focus ring, chip list, clear `x`, filter icon)
- Numeric input formatting (unit suffix, expression indicator, direction flip button)
- Checkbox & dropdown styling
- Preview rendering states (add/remove/error/warning colors)
