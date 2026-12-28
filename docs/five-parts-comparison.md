# Five parts, built by hand in both apps

On 2026-12-27 the same five parts were built in Onshape and in SolidShape, one part studio each, by
clicking and typing only. Every step was recorded in both apps at 1440 × 900 and compared frame by
frame; what differed was changed in SolidShape and the step repeated.

The recordings are in `docs/screenshots/five-parts/` on the machine they were made on. They are left
out of the repository because it is public. Frame names start with the part number: `p3c_…` belongs
to the third part.

## The parts

| Part | Features, in order | Faces |
|---|---|---|
| 1 Mounting plate | Sketch 1, Extrude 1, Sketch 2, Extrude 2 (Remove), Fillet 1, Chamfer 1 | 20 |
| 2 Revolved knob | Sketch 1, Revolve 1, Fillet 1, Sketch 2, Extrude 1 (Remove), Circular pattern 1 | 12 |
| 3 Shelled enclosure | Sketch 1, Extrude 1, Shell 1, Sketch 2, Extrude 2 (Remove), Linear pattern 1 | 15 |
| 4 L bracket | Sketch 1, Extrude 1 (Symmetric), Sketch 2, Hole, Mirror 1 | 10 |
| 5 Loft part | Sketch 1, Plane 1, Sketch 2, Loft 1, Extrude 1 (Add) | 7 |

## The steps

These are the steps as done in both apps. "Same" means the same clicks and keys gave the same dialog,
the same preview and the same result.

### 1 Mounting plate

| Step | Now |
|---|---|
| Sketch, pick Top in the tree. The view turns to the plane. | Same |
| `R`, click the origin, click a corner. The width box opens by itself. | Same |
| Type 80, Enter. The upright sides turn white and the height box opens. Type 50, Enter. | Same |
| Shift+E from the sketch. It closes the sketch and picks its region. | Same |
| Depth 10, Enter. Accept. | Same |
| Sketch on the top face, circle on the origin, 20. | Same |
| Shift+E, Remove, Through all. The direction flips into the part. | Same |
| Shift+F, pick the four upright edges, radius 8. Accept. | Same |
| Chamfer, pick the top face, 1 mm. All of its edges are chamfered. | Same |

### 2 Revolved knob

| Step | Now |
|---|---|
| Sketch on Front, line tool, six lines for half the profile, closed on the first point. | Same |
| Dimension tool: 25, 12, 15, 18. | Same |
| Revolve, pick the axis line. Full turn by default. | Same |
| Fillet the top edge, 3 mm. | Same |
| Sketch on the face of the flange, circle Ø4, 17.5 from the centre. | Same |
| Extrude, Remove, Through all. | Same |
| Circular pattern, Feature pattern, pick Extrude 1 in the tree, pick the round side face as the axis, 6 instances. | Same |

### 3 Shelled enclosure

| Step | Now |
|---|---|
| Rectangle 60 × 40, extrude 20. | Same |
| Shell, pick the top face, 2 mm. | Same |
| Sketch on the front face, circle Ø6, 10 from two edges. | Same |
| Extrude, Remove, Up to next. | Same |
| Linear pattern, Feature pattern, pick an edge for the direction, 13 mm, 4 instances. | Same |

### 4 L bracket

| Step | Now |
|---|---|
| Sketch on Front, L profile with lines: 40, 34, 24, 6. | Same |
| Extrude 30, Symmetric. | Same |
| Sketch on the foot, one point, 25 and 8 from the edges. | Same |
| Hole, Simple, Drilled, 5 mm, Through all. | Onshape opened the dialog on Inch, SolidShape opens it on Metric |
| Mirror, Feature mirror, pick the hole, pick Front. | Same |
| Reopen Mirror, Hole, Extrude and Sketch by double-click. | Same |

### 5 Loft part

| Step | Now |
|---|---|
| Sketch on Top, centre rectangle 40 × 40. | Same |
| Plane, pick Top, offset 30. | Same |
| Sketch on Plane 1, circle Ø20 on the origin. | Same |
| Loft, pick both sketches. | Same clicks; the side faces are shaded a little differently |
| Extrude the top face by 10, Add. | Same |

## What was changed along the way

- **View cube:** drawn whole at every angle, with the arrows clear of it.
- **Planes:** seen edge-on they are a clean line, their names sit in the corner of the plane, and a
  picked plane is tinted beneath the part instead of over it.
- **Editing a feature** opens the dialog that made it, filled in, with the later features greyed out
  and a Final button when there are any.
- **Previews** show the resulting solid while values are typed.
- **Sketching:** size boxes open right after drawing, a line turns white as soon as it can only slide
  along itself, and a circle's size sits straight beside or above it.
- **Dialogs:** spacing and row heights are within one or two pixels of Onshape's.
- **Saving:** a document keeps all of its part studios and what was entered in every dialog. Before
  this, a reopened file had one studio left.

## What is still different

Since the five parts were made, every tool of the Part Studio and sketch toolbars has been added, each
checked by clicking through it in SolidShape. [`command-mapping.md`](command-mapping.md) lists them all,
with the ones SolidCraft cannot do.

Sketching:

- Onshape labels a finished polygon with its number of sides ("8x"), which can be edited. In SolidShape
  the number is set while drawing.
- The directions of a linear sketch pattern stay level and upright; in Onshape they can be turned.
- Use on an edge of the sketch's own face can be undone but not redone.
- A fillet whose size box is dismissed takes two undos: one brings the size back, one removes the fillet.
- Onshape shows an over-constrained sketch in red. SolidShape refuses the constraint that would cause it.
- An elliptical arc is held as a weighted spline, and a new rho lays the conic again on the same points.
- Lines tied down only by angles, tangency or symmetry turn white later than in Onshape, once both
  ends are fixed.

Parts:

- Onshape lets some incomplete dialogs be accepted and makes a failed feature. SolidShape keeps ✓
  grey until the feature can be built.
- Pattern instances that miss the part are red ghosts in Onshape. SolidShape leaves them out.
- The path of a loft may not have corners.
- Wrap makes solids only.
- Editing a decal moves its row to the end of the feature list.
- A tapped hole through several parts is tapped in all of them; Onshape can leave a clearance hole in the
  first ones.
- A selected plane has no corner handles for resizing it.
- The hole dialog starts on Metric.

Looks:

- Icons, fonts and colours differ on purpose.
- Threads are drawn as a fine line round the shaft or hole.
- Arrows on very short dimensions are placed differently.
- Loft faces are shaded slightly differently.
- A long selection name with an error is not cut short with an icon.
- The dimension tool does not highlight the row of the feature that owns the picked edge.

Options inside a dialog that SolidCraft has no equivalent for are greyed out, with the reason in their
tooltip.
