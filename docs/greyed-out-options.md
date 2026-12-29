# Greyed-out options

Every option and tool that is greyed out in SolidShape, checked against SolidCraft 0.76.0.

- [Questions](#questions): SolidCraft can do it, or something close, but not the way Onshape does. Each needs a decision.
- [Automatic](#automatic): SolidCraft always does it, so there is nothing to switch.
- [Not planned](#not-planned): left out on purpose.
- [Not possible](#not-possible): nothing in SolidCraft comes close.
- [Now working](#now-working): what used to be grey.

## Questions

### Whole tools

| # | Onshape tool | What SolidCraft has | Suggestion |
|---|---|---|---|
| 1 | Form | No form library, but perforated fields and stiffening beads (`sheet.perforate`, `sheet.bead`) | Offer both as "Perforate" and "Bead" in the Form menu |
| 2 | Corner, Bend relief | Set for the whole sheet metal model, or for each flange when it is made; no later change to one corner | Put the settings in the Flange dialog and keep the two tools grey |
| 3 | Make joint | Joins two flanges that meet at a corner: butt, partial or full overlap (`sheet.corner_join`) | Build it, for corners between flanges only |
| 4 | Sheet metal loft | Turns a finished surface or solid into sheet metal (`sheet.convert`); each bend needs its real radius | Offer "Convert a loft surface" and test how well round-to-square ducts unfold |
| 5 | Cut list | A bill of materials that counts equal members (`assembly.bom`) | Build a table panel with length, profile and count |
| 8 | Tag, Query variable | Named selections (`named_selection.*`), which are lists and not live queries | Leave out until you miss them |

### Options in dialogs

| # | Dialog and option | What SolidCraft has | Suggestion |
|---|---|---|---|
| 13 | Loft: Tangent to profile, Normal direction, Tangent direction | An angle and a strength at each end ("At an angle", new in the list) | Work the angle out for flat profiles where it is the same all around |
| 14 | Loft: magnitudes on solids | Only on surfaces, or with "At an angle" | Make solids from a surface loft closed with two caps; slower, more steps |
| 15 | Fillet, Face blend: Conic | Circular and curvature-continuous only | Leave grey |
| 16 | Fillet: Partial fillet | Fillets run along the whole edge | Split the edge first; may break when the part changes |
| 17 | External thread: Add undercut | Not in the thread, but a groove can be cut with a hidden sketch | Build it |
| 18 | Face blend: Swept profile, Short and Long trims | Rolling ball; trims both walls or none | Leave grey |
| 19 | Body draft: Edges to hold, Draft on self, Plane corners | Drafts away from one parting entity | Leave grey |
| 20 | Draft, Move face: Reapply fillet | Draft leaves rounds as they are | Delete the round, draft, and round again by itself; can fail on tight parts |
| 21 | Curve pattern: Normal to face, patterns of faces along a curve | Turns with the curve or keeps its direction | Place each copy with its own transform; loses the live link to the curve |
| 22 | Wrap: Surface and Split | Raised or sunk only | Split by projecting the outline onto the face; exact on cylinders and cones |
| 23 | Replace face: Flip alignment | Picks the side by itself | Leave grey |
| 24 | Ruled surface: vertex overrides, cubic interpolation, lofted corner | One angle and distance for the whole surface | Leave grey |
| 25 | Curves: helix profiles, fit spline Match curvature, projected curve Normal to target, bridging Control points | Worked out by SolidShape, not by the engine | Build Match curvature and Normal to target; leave the rest |
| 26 | Offset curve: Euclidean, Round, Offset and extend | SolidShape measures along the face | Build Round; leave the rest |
| 27 | Routing curve: Segments | Straight pieces with bend radii | Leave grey until you use it |
| 28 | Hem: Rolled, Tear drop, Outer, closed corners | Flat hems with a gap, starting at the edge | Rolled can be made with a rolled flange; needs a test of its flat pattern |
| 29 | Tab: Subtraction offset | A tab only adds | Cut the clearance from the other part with a hidden step |
| 30 | Bend: own K factor for one bend | One K factor for each sheet metal rule | Leave grey |
| 31 | Sketch: Flow (G3) | G2 at most in a flat sketch; G3 works in Bridging curve | Leave grey |

## Automatic

These stay checked or unchecked, and the tooltip says why.

| Dialog | Option |
|---|---|
| Sweep | Extend to full path |
| Pattern, Mirror | Reapply features |
| Move face, Modify fillet | Reapply fillet, Delete fillet faces |
| Flange | Automatic miter |
| Bend, Jog | Preserve material, Use model K Factor |
| Frame | Lock profile faces |
| Wrap | Trim to target |
| Face blend | Propagation: only the two picked faces are blended |
| Curves | Approximate |
| Mate connector | Owner entity |
| Sheet metal | Finish sheet metal model: the flat pattern is always up to date |

## Not planned

- Comments, tab folders and view only mode. SolidCraft has nothing like them, and they are not needed.

## Not possible

- FeatureScript, Feature Studios and custom features. SolidCraft has scripts and plugins of its own.
- DWG and Parasolid files. DXF, SVG, STEP and IGES work.
- Constrained surface and Edit curve.
- PEM hardware in the Hole dialog. SolidCraft has press-in hardware for sheet metal (`sheet.hardware`) instead.
- Model-based definition.
- Cloud applications, sharing and live collaboration.

## Now working

| Dialog | Option |
|---|---|
| Material library | Your own materials with a name and a density, in Assign material and in the menu for new tabs. They are kept with SolidShape's settings, for every document |
| Variable Studio | A tab with variables that other studios insert in their variable table. SolidCraft keeps variables in each design, so SolidShape copies them and brings them up to date when a studio is opened |
| Derived | Parts of another Part Studio of the document, with other values for its variables if you like. It takes all solid parts of the studio or only the ones you choose; so do Insert in an assembly and Create drawing. Sketches and surfaces cannot be chosen. The parts follow the studio they come from when this one is opened |
| Configurations | A table of configurations with a value for each variable and a check mark for each feature that not all of them have. The one on screen is chosen above the feature list, and a derived part can use any of them. Lists and check boxes as inputs of their own, as in Onshape, are not there |
| Assemblies | A tab that holds instances of the Part Studios and assemblies of the document, with SolidCraft's joints: rigid, revolute, slider, cylindrical, pin slot, planar and ball. A joint is made from two picked faces, edges or corners, not from mate connectors. Also limits, gear, rack, screw and motion link relations, rigid groups, dragging parts, a bill of materials and interference detection. An inserted assembly moves as one piece |
| Drawings | A tab with a drawing of a Part Studio or an assembly, laid out by SolidCraft: base, projected, auxiliary, section and detail views; dimensions with tolerances; notes, center marks, center lines and balloons; parts list; several sheets with their title blocks; PDF, DXF, SVG and PNG. It follows the model when it is opened. Model dimensions puts the dimensions of sketches and features on the views; those of chamfers, the wall of a shell, the spacing of a pattern and some angles are not among them, which a message then names. Limits and tolerances on dimensions, geometric tolerances with datums (ISO 1101 or ASME Y14.5) and surface finish, which is a symbol SolidShape draws because SolidCraft has none. Not there: dimensions of the model in drawings of assemblies, weld symbols, broken and stepped section views, hole tables |
| Composite part | The whole tool, open and closed. It only exists in SolidShape's parts list, so undo does not reach it |
| Extrude | Direction, also at an angle to the sketch; start and second end on any entity |
| Sweep | Lock profile faces |
| Loft | Match tangent, Match curvature, magnitudes on surfaces, isocurves |
| Chamfer | Tangent measurement, direction overrides |
| Draft | Tangent propagation |
| Hole | Up to next |
| Face blend | Asymmetric, Chamfer, No trim, Detached, blends between two surfaces |
| Body draft | Faces to draft |
| Wrap | Intersect |
| Ruled surface | No corner, ruled lines |
| Isocline, Offset curve | Splitting the faces |
| Bridging curve | Match flow (G3) |
| Decal | Free width and height |
| Flange, Bend, Jog | Up to entity, Align to geometry, Angle from direction, all alignments |
| Sheet metal model | Extrude up to next, face, part and vertex |
| Frame, Gusset, End cap | Corner overrides; rectangular gussets; rectangle, circle and internal caps |
| Corner break | The whole tool |
