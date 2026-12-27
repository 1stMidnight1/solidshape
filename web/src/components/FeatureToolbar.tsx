import React from 'react';
import { Icon } from '../icons';
import type { DialogKind, MenuEntry } from '../types';

interface FeatureToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  activeDialog: DialogKind | null;
  onUndo: () => void;
  onRedo: () => void;
  onOpenDialog: (kind: DialogKind) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onOpenSearch: () => void;
}

export const FeatureToolbar: React.FC<FeatureToolbarProps> = ({
  canUndo,
  canRedo,
  activeDialog,
  onUndo,
  onRedo,
  onOpenDialog,
  onOpenMenu,
  onOpenSearch,
}) => {
  const showDropdown = (e: React.MouseEvent<HTMLButtonElement>, entries: MenuEntry[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.left - 30, r.bottom + 2, entries);
  };

  return (
    <div className="ss-toolbar" role="toolbar" aria-label="Part Studio features">
      <div className="ss-toolbar-scroll">
        <button type="button" className="ss-tool-btn" disabled={!canUndo} title="Undo (Ctrl+Z)" onClick={onUndo}>
          <Icon name="undo" size={17} />
        </button>
        <button type="button" className="ss-tool-btn" disabled={!canRedo} title="Redo (Ctrl+Y)" onClick={onRedo}>
          <Icon name="redo" size={17} />
        </button>

        <div className="ss-tool-sep" />

        <button
          type="button"
          className={`ss-tool-btn labeled ${activeDialog === 'sketch' ? 'active' : ''}`}
          title="Sketch"
          onClick={() => onOpenDialog('sketch')}
        >
          <Icon name="sketch" size={17} />
          <span>Sketch</span>
        </button>

        <div className="ss-tool-sep" />

        {/* Create Solid / Surface group */}
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'extrude' ? 'active' : ''}`}
          title="Extrude (E)"
          onClick={() => onOpenDialog('extrude')}
        >
          <Icon name="extrude" size={18} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'revolve' ? 'active' : ''}`}
          title="Revolve"
          onClick={() => onOpenDialog('revolve')}
        >
          <Icon name="revolve" size={18} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'sweep' ? 'active' : ''}`}
          title="Sweep"
          onClick={() => onOpenDialog('sweep')}
        >
          <Icon name="sweep" size={18} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'loft' ? 'active' : ''}`}
          title="Loft"
          onClick={() => onOpenDialog('loft')}
        >
          <Icon name="loft" size={18} />
        </button>
        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'thicken' ? 'active' : ''}`}
            title="Thicken"
            onClick={() => onOpenDialog('thicken')}
          >
            <Icon name="thicken" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="More create tools"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Thicken', onClick: () => onOpenDialog('thicken') },
                { label: 'Enclose', disabled: true, tooltip: 'Partial parity: solid.boundary_fill (post-V1 gap)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <div className="ss-tool-sep" />

        {/* Modify Edges / Faces */}
        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'fillet' ? 'active' : ''}`}
            title="Fillet (Shift+F)"
            onClick={() => onOpenDialog('fillet')}
          >
            <Icon name="fillet" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="More fillet tools"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Fillet', shortcut: 'Shift+F', onClick: () => onOpenDialog('fillet') },
                { label: 'Face blend', disabled: true, tooltip: 'Partial parity: surface.blend (post-V1)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'chamfer' ? 'active' : ''}`}
          title="Chamfer"
          onClick={() => onOpenDialog('chamfer')}
        >
          <Icon name="chamfer" size={18} />
        </button>

        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'draft' ? 'active' : ''}`}
            title="Draft"
            onClick={() => onOpenDialog('draft')}
          >
            <Icon name="draft" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="More draft tools"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Draft', onClick: () => onOpenDialog('draft') },
                { label: 'Body draft', disabled: true, tooltip: 'SolidCraft gap — not available' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'rib' ? 'active' : ''}`}
          title="Rib"
          onClick={() => onOpenDialog('rib')}
        >
          <Icon name="rib" size={18} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'shell' ? 'active' : ''}`}
          title="Shell"
          onClick={() => onOpenDialog('shell')}
        >
          <Icon name="shell" size={18} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'hole' ? 'active' : ''}`}
          title="Hole"
          onClick={() => onOpenDialog('hole')}
        >
          <Icon name="hole" size={18} />
        </button>
        <button
          type="button"
          className="ss-tool-btn"
          disabled
          title="External thread — backend supported: solid.thread (post-V1 dialog)"
        >
          <Icon name="thread" size={18} />
        </button>

        <div className="ss-tool-sep" />

        {/* Pattern & Mirror */}
        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'linearPattern' ? 'active' : ''}`}
            title="Linear pattern"
            onClick={() => onOpenDialog('linearPattern')}
          >
            <Icon name="patternLinear" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Pattern tools"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Linear pattern', onClick: () => onOpenDialog('linearPattern') },
                { label: 'Circular pattern', onClick: () => onOpenDialog('circularPattern') },
                { label: 'Curve pattern', disabled: true, tooltip: 'Backend supported: solid.pattern.path (post-V1)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'mirror' ? 'active' : ''}`}
          title="Mirror"
          onClick={() => onOpenDialog('mirror')}
        >
          <Icon name="mirror" size={18} />
        </button>

        <div className="ss-tool-sep" />

        {/* Boolean, Split, Transform, Delete */}
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'boolean' ? 'active' : ''}`}
          title="Boolean (Union / Subtract / Intersect)"
          onClick={() => onOpenDialog('boolean')}
        >
          <Icon name="boolean" size={18} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'split' ? 'active' : ''}`}
          title="Split part"
          onClick={() => onOpenDialog('split')}
        >
          <Icon name="split" size={18} />
        </button>
        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'transform' ? 'active' : ''}`}
            title="Transform (Move / Rotate / Copy)"
            onClick={() => onOpenDialog('transform')}
          >
            <Icon name="transform" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Transform & wrap tools"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Transform', onClick: () => onOpenDialog('transform') },
                { label: 'Wrap', disabled: true, tooltip: 'Partial parity: solid.emboss (post-V1 gap)' },
                { label: 'Decal', disabled: true, tooltip: 'Backend supported: canvas.decal (post-V1)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>
        <button
          type="button"
          className={`ss-tool-btn ${activeDialog === 'deletePart' ? 'active' : ''}`}
          title="Delete part"
          onClick={() => onOpenDialog('deletePart')}
        >
          <Icon name="deletePart" size={17} />
        </button>

        <div className="ss-tool-sep" />

        {/* Direct edit & Construction */}
        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'moveFace' ? 'active' : ''}`}
            title="Move / Offset face"
            onClick={() => onOpenDialog('moveFace')}
          >
            <Icon name="modifyFillet" size={17} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Direct edit tools"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Modify fillet', disabled: true, tooltip: 'SolidCraft gap — no standalone command' },
                { label: 'Delete face', onClick: () => onOpenDialog('deleteFace') },
                { label: 'Move face (Offset)', onClick: () => onOpenDialog('moveFace') },
                { label: 'Replace face', disabled: true, tooltip: 'Backend supported: solid.replace_face (post-V1)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${activeDialog === 'plane' ? 'active' : ''}`}
            title="Plane"
            onClick={() => onOpenDialog('plane')}
          >
            <Icon name="plane" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Construction, surfaces, curves & variables"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Plane', onClick: () => onOpenDialog('plane') },
                { label: 'Variable', onClick: () => onOpenDialog('variables') },
                { separator: true, label: '' },
                { label: 'Offset surface', disabled: true, tooltip: 'Backend supported: surface.offset (post-V1)' },
                { label: 'Boundary surface', disabled: true, tooltip: 'Backend supported: surface.boundary (post-V1)' },
                { label: 'Fill', disabled: true, tooltip: 'Backend supported: surface.patch (post-V1)' },
                { label: 'Ruled surface', disabled: true, tooltip: 'Backend supported: surface.ruled (post-V1)' },
                { separator: true, label: '' },
                { label: 'Helix', disabled: true, tooltip: 'Gap: solid.coil builds solids only' },
                { label: '3D fit spline', disabled: true, tooltip: 'Backend supported: sketch.spline3d (post-V1)' },
                { label: 'Projected curve', disabled: true, tooltip: 'Backend supported: sketch.project_to_surface' },
                { label: 'Bridging curve', disabled: true, tooltip: 'SolidCraft gap' },
                { label: 'Composite curve', disabled: true, tooltip: 'SolidCraft gap' },
                { label: 'Composite part', disabled: true, tooltip: 'SolidCraft gap' },
                { label: 'Query variable', disabled: true, tooltip: 'SolidCraft gap' },
                { label: 'Mate connector', shortcut: 'Ctrl+M', disabled: true, tooltip: 'Backend supported: joint.origin' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <button type="button" className="ss-tool-btn" disabled title="Frames — post-V1 (cut list gap)">
          <Icon name="frame" size={17} />
        </button>
        <button type="button" className="ss-tool-btn" disabled title="Sheet metal — post-V1 (loft/jog/flex PCB gaps)">
          <Icon name="sheetMetal" size={17} />
        </button>
        <button type="button" className="ss-tool-btn" disabled title="Custom features — FeatureScript incompatible (SolidCraft uses Rhai/TS/WASM plugins)">
          <Icon name="customFeature" size={17} />
        </button>
      </div>

      <button
        type="button"
        className="ss-search-trigger"
        title="Search tools & commands (Alt+C / Ctrl+K)"
        onClick={onOpenSearch}
      >
        <span>Search tools…</span>
        <span className="ss-kbd">alt c</span>
      </button>
    </div>
  );
};
