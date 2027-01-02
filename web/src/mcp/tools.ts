/** What an AI is told about the tools. The server answers `tools/list` with this without opening a document. */
type Schema = Record<string, unknown>;
export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Schema;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: false };
}

const text = (description?: string): Schema => ({ type: 'string', ...(description && { description }) });
const num = (description?: string): Schema => ({ type: 'number', ...(description && { description }) });
const yes = (description?: string): Schema => ({ type: 'boolean', ...(description && { description }) });
const one = (options: string[], description?: string): Schema => ({ type: 'string', enum: options, ...(description && { description }) });
const list = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description && { description }) });
const either = (description: string, ...anyOf: Schema[]): Schema => ({ description, anyOf });
const object = (properties: Record<string, Schema>, required: string[] = [], description?: string): Schema => ({ type: 'object', properties, ...(required.length && { required }), ...(description && { description }) });
const numbers = (n: number, description?: string): Schema => ({ type: 'array', items: { type: 'number' }, minItems: n, maxItems: n, ...(description && { description }) });
const size = (description: string) => either(description, { type: 'number' }, { type: 'string' });

const WAY = 'x, y or z (either way), +x or -x and so on (one way), or three numbers';
const QUERY: Record<string, Schema> = {
  kind: one(['face', 'edge', 'vertex', 'curve', 'point', 'region'], 'curve, point and region are of sketches, the others of parts. Default: face.'),
  part: text('Only of this part'),
  feature: text('Only what this feature made'),
  sketch: text('Only of this sketch'),
  of: either('Only what touches this: the edges of a face, the faces along an edge, the corners of either', { type: 'string' }, list(text())),
  surface: text('Shape of a face: plane, cylinder, cone, sphere, torus and so on'),
  shape: one(['line', 'circle', 'arc', 'other'], 'Shape of an edge or curve'),
  direction: either(`The way a flat face looks or a line runs: ${WAY}`, { type: 'string' }, numbers(3)),
  radius: num('mm'),
  length: num('mm'),
  near: numbers(3, 'A point of the model in mm: gives the nearest, unless within or limit is given'),
  within: num('With near: no further away than this, in mm'),
  most: either(`Only what lies furthest this way, such as "+z" for the top: ${WAY}`, { type: 'string' }, numbers(3)),
  limit: num('At most this many'),
};
const ref = (description: string) => either(`${description}. A name from get_overview or find_geometry, or a description like in find_geometry`, { type: 'string' }, { type: 'object' });
const refs = (description: string) => list(either('', { type: 'string' }, { type: 'object' }), `${description}. Names from get_overview or find_geometry, or descriptions like in find_geometry; a description stands for everything it fits.`);

const STEP = `Steps are done in order and all of them or none. Coordinates are [x, y] in mm in the sketch's own axes (get_sketch and the answer tell how these lie in space); a point can also be named: "origin", "line1.start", "line1.end", "circle1.center", or a point the sketch lists. Ending at a place where a point is joins both. Give a step an id to name what it makes: one curve is then id itself, several are id[1], id[2] and so on in the order they are drawn, and each curve has its .start, .end and .center. A rectangle has id.bottom, id.right, id.top and id.left, and the corners id.bottom_left and so on. A size given to a step is id.width, id.diameter and so on. The answer lists all names; they hold for this call, while the names of the sketch itself (l1, c1, p1, k1), which the answer and get_sketch tell, stay. Lengths are numbers in mm or expressions with units and variables, such as "#width / 2". Sizes given to a step (width, diameter, radius …) become dimensions; plain coordinates do not. Aim for a fully defined sketch; the answer says what is still free.
Drawing:
- line: from, to; or points [several], closed. rectangle: corner + opposite, or corner + width + height, or center + width + height, or points (three corners). circle: center + diameter or radius or through; or points (three). arc: start, end and one of through, center (as far from start as from end; clockwise: true for the other way round), tangent: true; radius. ellipse: center, major (a point), minor (a radius). polygon: center, sides, diameter or radius, across: "flats" (default) or "corners", angle. slot: from, to, width; or along [curves], width. spline: points, closed. bezier: points. conic: start, end, apex, rho. point: at. text: text, at, height, font, bold, italic. image: file, at, width. insert: file (DXF or SVG).
- construction: true on any of these makes construction geometry.
From the model: use: items (edges, faces or curves to project). intersect: items (faces the sketch plane cuts). mesh_section: items (parts, usually meshes): lines, arcs, circles and splines fitted to where the sketch plane cuts them.
Changing: offset: curves, distance, side "in", "out" or a point. fillet: corners, radius. chamfer: corners, distance, distance2. mirror: curves, line. linear_pattern: curves, count, spacing, direction, count2, spacing2, direction2. circular_pattern: curves, center, count, angle. transform: curves, move [x, y], angle, scale, center, copy. trim: curve, at (a point on the piece that goes). extend: point, to. split: curve, at. construction: curves, on. move_point: point, to. delete: items.
Constraints and dimensions: constrain: type, items (for symmetric: two alike and then the line). dimension: items (one curve, or two things), value; orientation "horizontal" or "vertical", type "angle", "radius" or "diameter" where it is not clear; without value it is only shown. set_dimension: dimension, value. auto_constrain: adds the constraints and dimensions still missing for the whole sketch, in the sizes it is drawn in; point (where dimensions start, default the origin), dimensions: false for constraints only. Set the sizes that matter yourself first.`;
const point = (description?: string) => either(description ?? '[x, y] or the name of a point', list({}), { type: 'string' });
const STEPS = list(
  object(
    {
      op: one(['line', 'rectangle', 'circle', 'arc', 'ellipse', 'polygon', 'slot', 'spline', 'bezier', 'conic', 'point', 'text', 'image', 'insert', 'use', 'intersect', 'mesh_section', 'offset', 'fillet', 'chamfer', 'mirror', 'linear_pattern', 'circular_pattern', 'transform', 'trim', 'extend', 'split', 'construction', 'delete', 'move_point', 'constrain', 'dimension', 'set_dimension', 'auto_constrain']),
      id: text('A name for what the step makes'),
      from: point(), to: point(), points: list(point()), closed: yes(), corner: point(), opposite: point(), center: point(), through: point(), start: point(), end: point(), at: point(), major: point(), apex: point(), point: point(),
      width: size(''), height: size(''), diameter: size(''), radius: size(''), minor: size(''), distance: size(''), distance2: size(''), spacing: size(''), spacing2: size(''), value: size(''),
      count: num(), count2: num(), sides: num(), angle: num('Degrees'), rho: num(), scale: num(),
      items: refs('What the step is about'), curves: list(text()), curve: text(), line: text(), along: list(text()), corners: list({}), dimension: text(),
      type: text('For constrain: coincident (two lines then lie on one line), concentric, parallel, tangent, horizontal, vertical, perpendicular, equal, midpoint, normal, pierce, symmetric, fix, curvature'),
      orientation: one(['horizontal', 'vertical']), across: one(['flats', 'corners']), side: point('"in", "out" or a point'), direction: either('[x, y] or a line', list(num()), { type: 'string' }), direction2: either('[x, y] or a line', list(num()), { type: 'string' }), move: numbers(2),
      text: text(), font: text(), bold: yes(), italic: yes(), file: text('From send_file'),
      dimensions: yes(), construction: yes(), clockwise: yes(), tangent: yes(), copy: yes(), on: yes(), infer: yes('false: a line that is nearly horizontal or vertical is not made so'),
    },
    ['op']
  ),
  'The steps, in order'
);
const FEATURE: Record<string, Schema> = {
  name: text('Name of the feature'),
  options: { type: 'object', description: 'Option name → value, as listed by describe_features. Lengths and angles are numbers (mm, degrees) or expressions with units and variables, such as "12 mm" or "#wall * 2".' },
  selections: { type: 'object', description: 'Selection name → what is picked: a name from get_overview or find_geometry, a description like {"kind": "edge", "part": "Part 1", "direction": "z"}, or a list of these. A description stands for everything it fits.' },
};

const DO = list(
  object(
    {
      do: one(['insert', 'duplicate', 'delete', 'ground', 'unground', 'rigid_group', 'rename', 'suppress', 'unsuppress', 'flip', 'move_joint', 'relate']),
      from: text('insert: the Part Studio or assembly'), parts: list(text(), 'insert: only these parts. Default: all'), separate: yes('insert: true makes each part an instance of its own'), configuration: text('insert: a configuration of it'),
      instance: text('An instance, such as "#3" or its name'), instances: list(text()), joint: text('A joint'), other: text('relate: the driven joint'), name: text('rename: the new name'),
      value: size('move_joint: how far from the 0 of the joint, mm or degrees'), values: list({}, 'move_joint: for joints that move in several ways'),
      relation: text('relate: gear, rack_pinion, screw or motion_link. delete: the relation, such as "#2"'),
      radius_a: size('gear, rack_pinion: mm'), radius_b: size('gear: mm'), pitch: size('screw: mm per turn'), ratio: num('motion_link'), offset: num('motion_link'), reverse: yes(),
    },
    ['do']
  ),
  'The steps, in order'
);

const spot = either('A place, or a list of places: [x, y] on paper, or a point of the model [x, y, z] together with view', list({}));
const SHEET_STEP = `Places on paper are [x, y] in mm from the lower left corner of the sheet. What a dimension or symbol holds on to is given in on: best as a point of the model [x, y, z] on the edge meant (the "middle" or "point on it" that find_geometry tells) together with view, or as a place on a line of the sheet. Views go by their id, their name, or what they show, such as "front" or "top". With id, note, datum, tolerance_frame and surface_finish change what is there.
- add_view: at, orientation, scale "1:2", style. project_view: view, side (left, right, above, below, above_right …), at. auxiliary_view: on (an edge), view. section_view: view, line [[x, y], [x, y]], at. detail_view: view, center, radius, at, scale. edit_view: view, orientation, scale, style, tangent_edges, at.
- model_dimensions: view (shows the dimensions of sketches and features). dimension: on (one or two places), view, measure (distance, length, diameter, radius, angle, center_distance), direction (horizontal, vertical), at (where its text goes), text, decimals, role (reference, basic), tolerance {plus, minus}, {upper, lower} or {fit: "H7"}. edit_dimension: id and the same.
- note: text, at, text_height, on + view for a leader. balloon: on, view, at. parts_list. datum: letters, on + view, at. tolerance_frame: characteristic (position, flatness, perpendicularity …), value, diameter, material, datums, on + view, at; without on, view is the id of a dimension it belongs to. surface_finish: surface (machined, any_process, not_machined), text "Ra 3.2", on + view, at. center_mark: on, view. center_line: on (two edges), view.
- move: ids, by [x, y]. delete: ids. add_sheet: name, size. open_sheet, delete_sheet: sheet. edit_sheet: name, size, landscape, scale, title_block {cell: text}, projection, standard.`;
const PAPER = list(
  object(
    {
      do: one(['add_view', 'project_view', 'auxiliary_view', 'section_view', 'detail_view', 'edit_view', 'model_dimensions', 'dimension', 'edit_dimension', 'note', 'balloon', 'parts_list', 'datum', 'tolerance_frame', 'surface_finish', 'center_mark', 'center_line', 'move', 'delete', 'add_sheet', 'open_sheet', 'edit_sheet', 'delete_sheet']),
      id: text(), ids: list(text()), view: text(), side: text(), orientation: one(['front', 'back', 'top', 'bottom', 'left', 'right', 'isometric']), scale: text('Such as "1:2"'),
      style: one(['hidden_removed', 'hidden_visible', 'shaded', 'shaded_without_edges']), tangent_edges: text(), at: numbers(2, 'On paper, mm'), by: numbers(2), on: spot, line: list(numbers(2)), center: numbers(2), radius: num(),
      measure: one(['distance', 'length', 'diameter', 'radius', 'angle', 'center_distance']), direction: one(['horizontal', 'vertical']), text: text(), text_height: num('mm'), align: one(['left', 'center', 'right']), decimals: num(), role: text(),
      tolerance: { type: 'object' }, characteristic: text(), value: num(), diameter: yes(), material: text(), datums: list(text()), letters: text(), surface: one(['machined', 'any_process', 'not_machined']),
      sheet: text(), name: text(), size: one(['a4', 'a3', 'a2', 'a1', 'a0']), landscape: yes(), projection: one(['first', 'third']), standard: text(), title_block: { type: 'object' },
    },
    ['do']
  ),
  'The steps, in order'
);

const tool = (name: string, title: string, kind: 'read' | 'write' | 'delete', description: string, properties: Record<string, Schema> = {}, required: string[] = []): Tool => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties, ...(required.length && { required }) },
  annotations: { readOnlyHint: kind === 'read', ...(kind !== 'read' && { destructiveHint: kind === 'delete' }), openWorldHint: false },
});

/** Done by the server itself. */
export const LIBRARY_TOOLS: Tool[] = [
  tool('list_documents', 'List documents', 'read', 'The documents you can open with their names and ids, newest first, and your folders.', { search: text('Only documents with this in their name'), trash: yes('Those in the trash instead') }),
  tool('open_document', 'Open a document', 'read', 'Tells what is in a document, like get_overview, and the link people open it with. Other tools take the document by its name or id whether or not it was opened with this.', { document: text('Name, id or link') }, ['document']),
  tool('create_document', 'Create a document', 'write', 'Makes a new document with an empty Part Studio and tells its id; or one from a file: STEP, STL, 3MF, OBJ, a SolidCraft design (.sc) or a ZIP of one.', { name: text(), folder: text('Name or id of a folder'), units: one(['mm', 'cm', 'm', 'in', 'ft'], 'Units people see. Tools always take and give mm.'), file: text('From send_file') }),
  tool('manage_documents', 'Organize documents', 'delete', 'Renames, copies, moves, stars, trashes and restores documents, and makes, renames and deletes folders. Sharing a document and deleting one for good are left to people in SolidShape.', {
    action: one(['rename', 'duplicate', 'move', 'star', 'unstar', 'trash', 'restore', 'create_folder', 'rename_folder', 'delete_folder']),
    documents: list(text(), 'Names or ids'), folder: text('Name or id. For move: where to; leave it out for none. For create_folder: the folder to make it in.'), name: text('For rename, duplicate, create_folder, rename_folder'),
  }, ['action']),
  tool('send_file', 'Send a file', 'write', 'Brings a file to SolidShape: a model for create_document or tabs import, a picture, DXF or SVG for a sketch. Small files go in data as base64. For others leave data out: the answer has a link to send the file to with curl. Then give the name in the answer, such as "file-…", to the tool that needs it.', { name: text('File name with its ending'), data: text('Base64') }, ['name']),
];

/** Done in the window of a document, which each of them has to be told: chats of one app need not know of each other. */
export const TOOLS: Tool[] = [
  tool('get_overview', 'Look at the document', 'read', 'The tabs of the document and everything in the open one: features in order with their options, selections, sketch dimensions and errors; parts with volume and box; variables; or the instances and joints of an assembly, or what is on a drawing. Options that are at their default are left out. The names it gives are those the other tools take.'),
  tool('view_model', 'See the model', 'read', 'A picture of the parts, or of the sheet if a drawing is open.', {
    view: either('iso (default), front, back, left, right, top, bottom, dimetric, trimetric, or the direction from the model to the eye', { type: 'string' }, numbers(3)),
    parts: list(text(), 'Only these parts'), sketches: either('true to show all sketches, or the names of some', { type: 'boolean' }, list(text())),
    highlight: refs('Shown in orange, to check a pick'), zoom_to: refs('What fills the picture'),
    section: object({ plane: one(['x', 'y', 'z'], 'The axis the cut is square to'), at: num('Where on it, mm'), flip: yes('Keep the other side') }, ['plane', 'at'], 'Cuts the model open'),
    width: num('Pixels'), height: num('Pixels'),
  }),
  tool('find_geometry', 'Find geometry', 'read', 'Finds faces, edges, corners of parts, and curves, points and regions of sketches, with their size and place, and for round ones the center or axis. The names it gives can be used wherever something is picked, and so can the same description as an object. Examples: {"part": "Part 1", "direction": "+z", "most": "+z"} is the top face; {"kind": "edge", "part": "Part 1", "direction": "z"} are the upright edges; {"kind": "edge", "of": "face:Part 1/…"} are the edges of a face.', QUERY),
  tool('measure', 'Measure', 'read', 'Length, radius, area, angle and so on of one thing, or the distance and angle between two.', { items: refs('What to measure') }, ['items']),
  tool('mass_properties', 'Mass properties', 'read', 'Mass, volume, surface area, center of mass and moments of inertia.', { parts: list(text(), 'Default: all'), approximate: yes('false: exact even for parts with very many faces, which takes longer') }),
  tool('tabs', 'Tabs', 'delete', 'Opens, creates, imports, renames, duplicates or deletes the tabs of the document. The other tools work on the tab that was opened or created last; at first that is the one the document was saved with. People see nothing of which tab you have open.', {
    action: one(['open', 'create', 'import', 'rename', 'duplicate', 'delete']), tab: text('Name. Default for rename and duplicate: the open one'), type: one(['part-studio', 'assembly', 'variable-studio'], 'For create'), name: text('For create, import and rename'), file: text('For import, from send_file'),
  }, ['action']),
  tool('describe_features', 'What features take', 'read', 'Without type: every feature there is, with what it needs. With one type or several: all options and selections of these features, by the names add_feature takes, and their defaults. Give options as well to see what they bring up, such as {"mode": "revolve"}.', { type: either('Such as "extrude", or ["extrude", "hole", "fillet"]', { type: 'string' }, list(text())), options: { type: 'object' } }),
  tool('add_feature', 'Add a feature', 'write', 'Adds a feature at the end of the feature list (or at the rollback bar), as its dialog would: extrude, revolve, sweep, loft, hole, fillet, chamfer, shell, draft, thread, patterns, boolean, sheet metal, planes and more. In an assembly, joint adds a joint. See describe_features for names.', { type: text(), ...FEATURE }, ['type']),
  tool('get_feature', 'Look at a feature', 'read', 'All options and selections of a feature, joint or composite part as they are now, with what else each could be. get_overview has the ones that matter of every feature.', { feature: text('Name, or #id') }, ['feature']),
  tool('edit_feature', 'Edit a feature', 'write', 'Changes options or selections of a feature, joint or composite part. What is left out stays as it is; a selection that is given replaces the whole one.', { feature: text('Name, or #id'), ...FEATURE }, ['feature']),
  tool('change_features', 'Arrange features', 'delete', 'delete, suppress, unsuppress, rename, move (after another), folder (puts them in one named name), unpack_folder, roll_to (moves the rollback bar to just after a feature), roll_to_end, hide and show (sketches, planes and curves; without features all of them). In an assembly the joints are what can be deleted, suppressed, unsuppressed and renamed.', {
    action: one(['delete', 'suppress', 'unsuppress', 'rename', 'move', 'folder', 'unpack_folder', 'roll_to', 'roll_to_end', 'hide', 'show']), features: list(text(), 'Names, or #ids; a folder stands for what is in it'), name: text(), after: either('For move: the feature to put them after, null for the beginning', { type: 'string' }, { type: 'null' }), folder: text(),
  }, ['action']),
  tool('create_sketch', 'Create a sketch', 'write', `Draws a sketch on a plane or a flat face. ${STEP}`, { on: ref('Top, Front, Right, another plane, or a flat face'), name: text(), steps: STEPS }, ['on', 'steps']),
  tool('edit_sketch', 'Edit a sketch', 'write', 'Does more steps in a sketch that is there, moves it to another plane or renames it. The steps are those of create_sketch; get_sketch has the names of its curves, points and dimensions.', { sketch: text(), steps: list({ type: 'object' }, 'Like those of create_sketch'), on: ref('Another plane or flat face for it'), name: text() }, ['sketch']),
  tool('get_sketch', 'Look at a sketch', 'read', 'Everything in a sketch: curves, points, constraints, dimensions, regions, how its axes lie in space, and what is not fully defined.', { sketch: text() }, ['sketch']),
  tool('variables', 'Variables', 'delete', 'Lists the variables, or sets, renames and deletes them. In expressions a variable is written #name or just name. A value is a number, which is in mm, or an expression whose lengths and angles have units, such as "30 deg" or "3 * #wall + 2 mm". Variables made here belong to the open tab; those of a Variable Studio can be used in every tab that inserts it, assemblies included.', {
    set: list(object({ name: text(), value: size('Number in mm, or expression'), description: text(), rename: text('New name'), delete: yes() }, ['name'])), insert: text('A Variable Studio to use the variables of'), remove: text('A Variable Studio to stop using'),
  }),
  tool('configurations', 'Configurations', 'delete', 'Lists the configurations of a Part Studio, or changes them: configure adds columns: variables, features (there or not), or sizes of features and dimensions of sketches, rows adds or changes configurations, show switches to one.', {
    configure: list(text(), '#width, "Fillet 1", or a size such as "Extrude 1 Depth"; a wrong one is answered with those there are'), unconfigure: list(text()), rows: list(object({ name: text(), values: { type: 'object', description: 'Variable or size → value, or feature → true if it is there and false if not' }, rename: text(), delete: yes() }, ['name'])), show: text('The configuration to show'),
  }),
  tool('change_parts', 'Change parts', 'delete', 'Renames, colors, hides, isolates or deletes parts and gives them a material, a mass or properties. Without parts, properties are those of the Part Studio.', {
    parts: refs('Which parts'), faces: refs('With color: only these faces get it'), rename: text(), color: either('Such as #3366cc, null for the usual one', { type: 'string' }, { type: 'null' }), opacity: num('0 to 1'), material: text('One of the library, such as Steel, Aluminum, ABS Plastic, PLA or Oak, or with density any other name'), density: num('g/cm³, for a material that is not in the library'), mass_kg: either('Overrides the mass; null to go by the material again', { type: 'number' }, { type: 'null' }),
    properties: { type: 'object', description: 'description, part_number, revision, state, vendor, project, product_line, title_1, title_2, title_3, unit_of_measure, not_revision_managed, exclude_from_bom' }, visible: yes(), isolate: yes('Show only these; false ends it'), delete: yes(),
  }),
  tool('edit_assembly', 'Edit the assembly', 'delete', 'Works on the open assembly: insert parts of a Part Studio or whole assemblies, duplicate, delete, ground, group, rename, move and relate. An instance is what moves as one: insert makes one of everything it is given, and with separate one of each part, standing to each other as they were modelled. What would lie on something that is there is put beside it, but not with separate. The first instance of an assembly is grounded by itself. Joints are made with add_feature, type "joint".', { steps: DO }, ['steps']),
  tool('bill_of_materials', 'Bill of materials', 'read', 'The bill of materials of the open assembly.'),
  tool('interference', 'Interference', 'read', 'Finds parts that overlap as they stand. With joint: also takes that joint from one value to another, without changing the assembly, and tells where on the way parts overlap, where it can go no further, and how far the other joints move with it.', { joint: text('A joint of the open assembly'), from: size('Where it starts, mm or degrees. Default: its lower limit'), to: size('Where it ends. Default: its upper limit') }),
  tool('create_drawing', 'Create a drawing', 'write', 'Makes a drawing of a Part Studio or assembly in a new tab, with views and dimensions, and shows it.', {
    of: text('Tab. Default: the open one'), part: text('Only this part'), configuration: text(), name: text(), size: one(['a4', 'a3', 'a2', 'a1', 'a0']), projection: one(['first', 'third'], 'Default: third'), views: yes('false: an empty sheet'), dimensions: yes('false: views without dimensions'),
  }),
  tool('edit_drawing', 'Edit the drawing', 'delete', `Works on the open drawing and shows the sheet afterwards. ${SHEET_STEP}`, { steps: PAPER }, ['steps']),
  tool('undo', 'Undo', 'write', 'Undoes the last steps in this document, yours or those of others in it; everything one tool call did is one step. With redo they are done again.', { steps: num('Default: 1'), redo: yes() }),
  tool('history', 'Versions and history', 'delete', 'list shows what happened; create_version gives the current state (or entry id) a name; show looks at an older state, show_current goes back; restore makes an older state the current one, and nothing is lost.', { action: one(['list', 'create_version', 'show', 'show_current', 'restore']), id: text('Entry of the list, or the name of a version'), name: text(), description: text() }),
  tool('export', 'Export', 'read', 'Writes a file and gives a link to download it, which works for an hour. Parts: step, iges, 3dm, glb, usd, obj, 3mf, stl. A drawing that is open: pdf, dxf, svg, png. dxf of a sketch, flat face or sheet metal flat pattern: give of and what.', {
    format: text(), name: text('File name'), parts: list(text(), 'Default: all'), what: one(['face', 'sketch', 'flat_pattern'], 'For dxf of a model'), of: text('For dxf of a model: the face, sketch or part'), unit: one(['mm', 'cm', 'm', 'in', 'ft']), y_up: yes(), ascii: yes('STL as text'),
    quality: one(['coarse', 'medium', 'fine'], 'For meshes'), tolerance: num('For meshes: how far they may be off, mm'), separate: yes('One file per part'), dpi: num('For png'), folder: text('Keep it in this folder of the host computer instead'), overwrite: yes(),
  }, ['format']),
  tool('search_commands', 'Search engine commands', 'read', 'Finds commands of the SolidCraft engine underneath, for the rare case that no other tool does something.', { query: text() }, ['query']),
  tool('run_command', 'Run an engine command', 'delete', 'Runs a command of the engine found with search_commands. The other tools are better wherever they can do it, since people can edit in dialogs what they make.', { command: text(), params: { type: 'object' } }, ['command']),
];
for (const t of TOOLS) {
  const { properties, required, ...rest } = t.inputSchema as { properties: Record<string, Schema>; required?: string[] };
  t.inputSchema = { ...rest, properties: { document: text('Name or id of the document'), ...properties }, required: ['document', ...(required ?? [])] };
}

export const INSTRUCTIONS = `SolidShape is a parametric CAD program with Part Studios, assemblies and drawings. People see what you do live in their own window, can go on with it by hand, and edit in dialogs what you made with add_feature and create_sketch.
Every tool that works in a document takes its name or id in document. create_document makes one, list_documents shows what there is, and get_overview tells what is in one with the sizes of its features.
Tools take and give millimetres and degrees. In a formula each length and angle has its unit, such as "#width + 2 mm". Z is up; Top, Front and Right are the planes through the origin.
What to pick is given by a name from get_overview or find_geometry, or by a description, such as {"kind": "edge", "part": "Part 1", "direction": "z"}, which stands for everything it fits.
A model is easy to change later if the sizes that matter are variables, its sketches are fully defined, and features and parts have names that say what they are for. Whatever is changed is answered with what became different in the model; a call that fails says what was done before it failed. measure, mass_properties, interference and view_model check the result.`;
