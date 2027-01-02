/** What the engine says at length, and what is said instead. */
const SHORT: [RegExp, string][] = [
  [/the mesh is \d+ separate bodies/, 'This mesh has several separate pieces. Use the Standard method.'],
  [/mesh must be closed|the mesh is not closed/, 'This mesh has holes. Turn on Repair mesh.'],
  [/more than the \d+ conversion can take/, 'This mesh has too many triangles. Use Reduce mesh first.'],
  [/faces? left as the mesh's facets/, 'Areas that are not flat, cylindrical, conical, spherical or toroidal stay as triangles.'],
  [/reduction could not remove any/, 'This mesh cannot be reduced any further.'],
  [/reduction stopped at \d+ triangles/, 'The mesh cannot be reduced this far without losing its shape. It was reduced as far as possible.'],
  [/mesh bodies (can only be|have no)|is a mesh body/, 'This is a mesh. Use Convert mesh to make it a solid first.'],
  [/invalid value: dimension value -/, 'Enter a value above 0.'],
  [/it names one edge twice/, 'Click on two different edges.'],
  [/the offset circle would have no size/, 'The circle is too small for this width.'],
  [/the offset's shape changed at this distance/, 'The offset cannot follow this change. Delete it and make it again.'],
  [/rings round a tube\) or all open/, 'The curves of one direction have to be all closed or all open.'],
  [/result is not a closed solid/, 'This cannot be built here. Try another size or other edges and faces.'],
  [/there is already a parameter/, 'There is already a variable with this name.'],
  [/isn't a circle/, 'Click on a circle or an arc.'],
  [/isn't straight/, 'Click on a straight edge.'],
  [/isn't a whole cylinder in this view/, 'This view does not show the whole cylinder. Use another view.'],
  [/a view projected from a pictorial view/, 'This is not possible in an isometric view.'],
  [/a view made from a detail view/, 'This is not possible in a detail view.'],
  [/^No profile of .* is bounded by exactly the curves/i, 'A picked region is no longer there. Pick it again.'],
  [/\bno plane .*\(a plane is /, 'A plane this uses is missing. Pick it again.'],
  [/drafted cone or cylinder's axis is not along the pull/, 'A round face can only be drafted along its axis.'],
  [/the chamfer meets a corner of this kind/, 'The chamfer cannot be made at this corner. Try another distance or fewer edges.'],
  [/a drafted plane is square to the pull/, 'Pick faces that are not square to the pull direction.'],
  [/is where earlier rounds meet/, 'Pick the edge that runs into this corner, not the edge between the fillets.'],
  [/fillet executive failed|variable fillet: operation/, 'The fillet cannot be made here. Try a smaller radius or fewer edges.'],
  [/the intersection of .* projects to nothing/, 'These do not meet.'],
  [/the offset is refused: where it is tangent to an open face/, 'The shell cannot be made here. Try another thickness or other faces to remove.'],
  [/a blend on a moved face could not be taken off/, 'The fillets beside this face cannot follow. Remove or suppress them first.'],
  [/loft walls cross between sections/, 'The loft crosses itself between its profiles. Add a profile in between.'],
  [/the picks lie on \d+ bodies/, 'Pick edges of one part at a time.'],
  [/a drafted face is neither a plane nor a cone/, 'Only flat, cylindrical and conical faces can be drafted.'],
  [/a G2 corner .*where an edge is not rounded/, 'Smooth fillet corners needs every edge at a corner to be selected.'],
  [/the face is not on a frame member/, 'Pick the end face of a frame.'],
  [/face can't be moved by this amount/, 'The face cannot be moved this far. Try another distance.'],
  [/positive integer from 1 to 500|at most 500 instances|too many stored pattern instances/, 'A pattern in a sketch can have up to 500 copies in one direction and 1,300 in total. For more, pattern the feature instead.'],
  [/more than the \d+ the solver takes at once/, 'These are too many copies for one sketch. Use fewer, or pattern the feature instead.'],
  [/the view fits the sheet's drawing area, .* at no preset scale/, 'The view does not fit there. Place it further from the border.'],
  [/edges? skipped: .*meet tangentially/, 'Some edges were skipped because the faces beside them already meet smoothly.'],
  [/tolerance is finite, 1e-9 to 10000 mm/, 'Enter a tolerance between 0 and 10,000 mm.'],
  [/no sketch is being edited/, 'This sketch is closed. Open it again to continue.'],
  [/already (intersected|projected) into this sketch/, 'This is already in the sketch.'],
  [/choose two distinct lines/, 'Pick two different lines.'],
  [/deviation magnitude must be at most/, 'Enter a smaller tolerance.'],
  [/the gap left by face|healing this selection requires/, 'The faces around this one cannot close the gap it leaves. Select those beside it too, or change the feature that made it.'],
  [/offset's loops cross in a way/, 'The offset faces cross each other. Try a smaller distance.'],
  [/meeting at a vertex of (four|\d+) edges are not supported/, 'The fillet cannot be made at this corner. Try fewer edges.'],
  [/The rib curves do not face a body/, 'The rib does not meet a part. Turn it around or give it a depth.'],
  [/a closed or zero-length rib curve/i, 'Pick an open curve for the rib.'],
  [/with tangent propagation on/, 'Turn on Tangent propagation. A selected edge continues smoothly into the next one.'],
  [/expression: division by zero/, 'This divides by zero.'],
  [/^(?!.*(fits is|builds at)).*(fillet|chamfer) is larger than the faces beside its edges allow/, 'This is too large for the faces beside these edges. Try a smaller size.'],
  [/size must be positive and finite|distance must be positive/, 'Enter a value above 0.'],
  [/^No face at \[/i, 'A picked face is no longer there. Pick it again.'],
  [/^unknown body/i, 'A part this uses is no longer there.'],
  [/the edge has no blend edge use/, 'This does not work with these edges. Try fewer edges.'],
  [/wall may be too thick/, 'The wall is too thick for this part. Try a thinner one.'],
  [/unknown (sketch )?(curve|point|entity) `/, 'A picked item is no longer there. Pick it again.'],
  [/valid parameter name|reserved parameter path/, 'A name starts with a letter and has only letters, digits and _.'],
  [/dimension line cannot be placed between the measu/, 'The dimension cannot be placed there.'],
  [/^(?!.*that fits is).*the blend failed \(status/, 'This does not fit here. Try a smaller size or fewer edges.'],
  [/^(?!.*that fits is).*\bfailed \(status \d+\)/, 'This cannot be built. Try other sizes or selections.'],
];

/** What the engine says, without its own names for things. */
export function readable(e: unknown): string {
  const said = e instanceof Error ? e.message : String(e);
  const short = SHORT.find(([like]) => like.test(said));
  if (short) return short[1];
  const text = said
    .replace(/\s*\((it )?conflicts with [^)]*\)/, '')
    .replace(/^.*\bthe (largest (?:\w+ )?that fits is )/i, 'This does not fit here: the $1')
    .replace(/^.*\bit builds at a radius of ([\d.]+) mm$/i, 'This radius is too large here. Up to $1 mm works')
    .replace(/^\s*invalid (input|parameters|value)( for `[^`]*`)?:\s*/i, '')
    .replace(/(expression: )?unknown parameter `?([^`\s]+)`?/, 'there is no variable called "$2"')
    // The engine's own word for the part of it that failed.
    .replace(/^\s*SMLib [\w ]+: (SMLib rejected the input: |operation: )?/, '')
    .replace(/\s*\([\w]+(::\w+)+\)/g, '')
    .replace(/\bSMLib\b/g, 'the engine')
    .replace(/^not supported yet:\s*/i, 'Not possible yet: ')
    .replace(/\s*\(failing edge: [^)]*\)/, '')
    .replace(/ \(New Body makes it a body of its own\)/, '')
    .replace(/\s*\(tangent propagation blended [^)]*\)/, '')
    .replace(/ times the (\w+) given\b/, ' times the $1 entered')
    // Points are given in full, which tells nobody anything.
    .replace(/(,?\s+at)?\s*\((-?\d+(\.\d+)?, ){2}-?\d+(\.\d+)?\)/g, '')
    .replace(/\s*\(`?find_commands .*\)/, '')
    // The engine's own names of curves, which nobody sees.
    .replace(/^\s*`?[a-z]\d+`? is the wrong kind of entity for this:\s*/i, '')
    .replace(/shrink `?[a-z]\d+`? to a point: its constraints.*/i, 'shrink a curve to a point')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\d+\.\d{4,}/g, (n) => String(Number(Number(n).toFixed(3))))
    .trim();
  const full = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(full) ? full : `${full}.`;
}
