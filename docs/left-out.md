# What Onshape has and SolidShape leaves out

Tools and options of Onshape that are not in SolidShape. They do not show in the app. Checked against SolidCraft 0.76.0.

- [Could be built](#could-be-built): SolidCraft can do it, or something close.
- [Not needed](#not-needed): SolidCraft always does it, so there is nothing to choose.
- [Not planned](#not-planned): left out on purpose.
- [Not possible](#not-possible): nothing in SolidCraft comes close.
- [Built since](#built-since): what was on this list before.

## Could be built

### Tools

| Onshape tool | What SolidCraft has | How it could work |
|---|---|---|
| Form | No form library, but perforated fields and stiffening beads (`sheet.perforate`, `sheet.bead`) | Could be offered as "Perforate" and "Bead" in the Form menu |
| Corner, Bend relief | Set for the whole sheet metal model, or for each flange when it is made; no later change to one corner | Put the settings in the Flange dialog |
| Sheet metal loft | Turns a finished surface or solid into sheet metal (`sheet.convert`); each bend needs its real radius | Offer "Convert a loft surface" and test how well round-to-square ducts unfold |
| Tag, Query variable | Named selections (`named_selection.*`), which are lists and not live queries | Only when somebody needs it |

### Options in dialogs

| Dialog and option | What SolidCraft has | How it could work |
|---|---|---|
| Loft: Tangent to profile, Normal direction, Tangent direction | An angle and a strength at each end ("At an angle", new in the list) | Work the angle out for flat profiles where it is the same all around |
| Loft: magnitudes on solids | Only on surfaces, or with "At an angle" | Make solids from a surface loft closed with two caps; slower, more steps |
| Fillet, Face blend: Conic | Circular and curvature-continuous only | – |
| Fillet: Partial fillet | Fillets run along the whole edge | Split the edge first; may break when the part changes |
| Face blend: Swept profile, Short and Long trims | Rolling ball; trims both walls or none | – |
| Body draft: Edges to hold, Draft on self, Plane corners | Drafts away from one parting entity | – |
| Draft, Move face: Reapply fillet | Draft leaves rounds as they are | Delete the round, draft, and round again by itself; can fail on tight parts |
| Part patterns, Mirror: Remove, Intersect | Copies are new parts or join the part | Use Boolean on the copies |
| Make joint: Bend | Butt joints and overlaps only | Make the corner with a flange |
| Patterns: Simplified (not in Onshape) | Instances are drawn, and built for exports, drawings, assemblies and derived parts. Clicking one selects the pattern; their faces and edges cannot be picked, and the first one has to be a whole hole, pocket or boss on a flat face | Turn Simplified off to use them in later features |
| Cut list: editing cells | Worked out from the frames | – |
| Curve pattern: Normal to face | Turns with the curve or keeps its direction | Place each copy with its own transform; loses the live link to the curve |
| Features measured from other geometry (such as Transform along an edge, Helix, Belt), after a change of a Variable Studio in another tab | They follow with the next change in their own studio | Work them out on the server when the tab is opened |
| Wrap: Surface and Split | Raised or sunk only | Split by projecting the outline onto the face; exact on cylinders and cones |
| Replace face: Flip alignment | Picks the side by itself | – |
| Ruled surface: vertex overrides, cubic interpolation, lofted corner | One angle and distance for the whole surface | – |
| Curves: helix profiles, fit spline Match curvature, projected curve Normal to target, bridging Control points | Worked out by SolidShape, not by the engine | Match curvature and Normal to target could |
| Offset curve: Euclidean, Round, Offset and extend | SolidShape measures along the face | Round could |
| Routing curve: Segments | Straight pieces with bend radii | Only when somebody needs it |
| Hem: Rolled, Tear drop, Outer, closed corners | Flat hems with a gap, starting at the edge | Rolled can be made with a rolled flange; needs a test of its flat pattern |
| Tab: Subtraction offset | A tab only adds | Cut the clearance from the other part with a hidden step |
| Bend: own K factor for one bend | One K factor for each sheet metal rule | – |
| Sketch: Flow (G3) | G2 at most in a flat sketch; G3 works in Bridging curve | – |
| Extrude, Fillet, Chamfer, Hole: tolerance of a size | Tolerances only in drawings | – |
| Versions and history: Compare | Nothing for two states of a design | Open both and list the features that differ; drawing the difference needs both models at once |
| Versions and history: branches, merging | One line of history | Only when somebody needs it |
| Versions and history: Open in new browser tab, Copy link | An address names a document, not a state of it | Put the entry into the address |
| Versions and history: search by tab, person or date | Search by name, description and change | – |
| Sketch: Disable imprinting | The outline of a face is always imprinted | – |

## Not needed

SolidCraft does these by itself, always the same way.

| Dialog | Option | What happens |
|---|---|---|
| Sweep | Extend to full path | Always sweeps along the whole path |
| Pattern, Mirror | Reapply features | Always builds the feature again at each instance |
| Move face, Modify fillet, Delete face | Reapply fillet, Delete fillet faces | Worked out by itself |
| Flange | Automatic miter | Corners between flanges are always closed |
| Bend, Jog | Preserve material, Use model K Factor | The length of the sheet is kept, with the K Factor of the model |
| Frame | Lock profile faces | The profile turns along the lines by itself |
| Wrap | Trim to target | Only what lies on the target is wrapped |
| Face blend | Propagation | Only the two picked faces are blended |
| Curves | Approximate | Curves are fitted by themselves |
| Mate connector | Owner entity | Belongs to the Part Studio |
| Sheet metal | Finish sheet metal model | The flat pattern is always up to date |
| Sheet metal | Corner, Bend relief | Set once in the sheet metal model |
| Sketch | Show errors | Constraints that conflict are refused as they are made |
| Drawings | Section, detail and auxiliary views of an isometric or detail view | They start from a view that looks square at the part |
| Export | Version | STEP AP242, IGES 5.3 and Rhino 8 |
| Versions and history | Show/Hide merges and automatic versions | There are no branches, and every change is kept anyway |

## Not planned

- Comments, tab folders and view only mode. They were not wanted.

## Not possible

- FeatureScript, Feature Studios and custom features. SolidCraft has scripts and plugins of its own. Popular custom features are built in: Fill pattern, Advanced thread, Spur gear, Auto layout, Auto constrain and Belt (flat, without teeth or V profile), under Experimental features in the settings.
- DWG and Parasolid files. DXF, SVG, STEP and IGES work.
- Constrained surface and Edit curve.
- PEM hardware in the Hole dialog. SolidCraft has press-in hardware for sheet metal (`sheet.hardware`) instead.
- Model-based definition.
- Applications in the cloud.

## Built since

| Dialog | Option |
|---|---|
| Material library | Your own materials with a name and a density, in Assign material and in the menu for new tabs. They are kept with SolidShape's settings, for every document |
| Variable Studio | A tab with variables that other studios insert in their variable table. SolidCraft keeps variables in each design, so SolidShape copies them and brings them up to date when a studio is opened |
| Derived | Parts of another Part Studio of the document, with other values for its variables if you like. It takes all solid parts of the studio or only the ones you choose; so do Insert in an assembly and Create drawing. Sketches and surfaces cannot be chosen. The parts follow the studio they come from when this one is opened |
| Configurations | A table of configurations with a value for each variable, feature parameter and sketch dimension that differs, and a check mark for each feature that not all of them have. The one on screen is chosen in the table or above the feature list, and a derived part can use any of them. SolidCraft has one table in each design, so there is one list: several inputs, check boxes and variables as inputs, and configured properties, as in Onshape, are not there |
| Appearances | Colors and opacity of parts, and colors of single faces. Faces have the opacity of their part. Sketches, curves and features cannot be given a color |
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
| Make joint | Butt joints and partial overlaps between two flanges that meet at a corner |
| Cut list | A table of the frame's members with quantity, length and end angles, also as CSV |
| External thread | Add undercut |
