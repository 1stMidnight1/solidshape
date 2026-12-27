import React from 'react';
import { Icon } from '../icons';
import type { MenuEntry, SketchTool } from '../types';

interface SketchToolbarProps {
  tool: SketchTool;
  construction: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSelectTool: (tool: SketchTool) => void;
  onToggleConstruction: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onQuickExtrude: () => void;
  onQuickRevolve: () => void;
  onConstraint: (constraintCmd: string, label: string) => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onOpenSearch: () => void;
}

export const SketchToolbar: React.FC<SketchToolbarProps> = ({
  tool,
  construction,
  canUndo,
  canRedo,
  onSelectTool,
  onToggleConstruction,
  onUndo,
  onRedo,
  onQuickExtrude,
  onQuickRevolve,
  onConstraint,
  onOpenMenu,
  onOpenSearch,
}) => {
  const showDropdown = (e: React.MouseEvent<HTMLButtonElement>, entries: MenuEntry[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.left - 24, r.bottom + 2, entries);
  };

  return (
    <div className="ss-toolbar" role="toolbar" aria-label="Sketch tools">
      <div className="ss-toolbar-scroll">
        <button type="button" className="ss-tool-btn" disabled={!canUndo} title="Undo (Ctrl+Z)" onClick={onUndo}>
          <Icon name="undo" size={17} />
        </button>
        <button type="button" className="ss-tool-btn" disabled={!canRedo} title="Redo (Ctrl+Y)" onClick={onRedo}>
          <Icon name="redo" size={17} />
        </button>

        <div className="ss-tool-sep" />

        <button type="button" className="ss-tool-btn" title="Finish sketch & Extrude" onClick={onQuickExtrude}>
          <Icon name="extrude" size={18} />
        </button>
        <button type="button" className="ss-tool-btn" title="Finish sketch & Revolve" onClick={onQuickRevolve}>
          <Icon name="revolve" size={18} />
        </button>

        <div className="ss-tool-sep" />

        <button
          type="button"
          className={`ss-tool-btn ${tool === 'line' ? 'active' : ''}`}
          title="Line (L)"
          onClick={() => onSelectTool(tool === 'line' ? 'select' : 'line')}
        >
          <Icon name="line" size={18} />
        </button>

        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${tool === 'rectCorner' || tool === 'rectCenter' ? 'active' : ''}`}
            title={tool === 'rectCenter' ? 'Center point rectangle (R)' : 'Corner rectangle (G)'}
            onClick={() => onSelectTool(tool === 'rectCorner' ? 'select' : 'rectCorner')}
          >
            <Icon name={tool === 'rectCenter' ? 'rectCenter' : 'rect'} size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Rectangle types"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Corner rectangle', shortcut: 'G', checked: tool === 'rectCorner', onClick: () => onSelectTool('rectCorner') },
                { label: 'Center point rectangle', shortcut: 'R', checked: tool === 'rectCenter', onClick: () => onSelectTool('rectCenter') },
                { label: 'Aligned rectangle', disabled: true, tooltip: 'Post-V1 (backend: sketch.rectangle.three_point)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${tool === 'circle' ? 'active' : ''}`}
            title="Center point circle (C)"
            onClick={() => onSelectTool(tool === 'circle' ? 'select' : 'circle')}
          >
            <Icon name="circle" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Circle types"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Center point circle', shortcut: 'C', checked: tool === 'circle', onClick: () => onSelectTool('circle') },
                { label: '3 point circle', disabled: true, tooltip: 'Post-V1 (backend: sketch.circle.three_point)' },
                { label: 'Ellipse', disabled: true, tooltip: 'Post-V1 (backend: sketch.ellipse)' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <div className="ss-tool-group">
          <button
            type="button"
            className={`ss-tool-btn ${tool === 'arc3pt' ? 'active' : ''}`}
            title="3 point arc (A)"
            onClick={() => onSelectTool(tool === 'arc3pt' ? 'select' : 'arc3pt')}
          >
            <Icon name="arc" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Arc types"
            onClick={(e) =>
              showDropdown(e, [
                { label: '3 point arc', shortcut: 'A', checked: tool === 'arc3pt', onClick: () => onSelectTool('arc3pt') },
                { label: 'Tangent arc', disabled: true, tooltip: 'Post-V1 (backend: sketch.arc.tangent)' },
                { label: 'Center point arc', disabled: true, tooltip: 'Post-V1 (backend: sketch.arc.center_point)' },
                { label: 'Elliptical arc', disabled: true, tooltip: 'SolidCraft gap — not available' },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>

        <button
          type="button"
          className={`ss-tool-btn ${tool === 'polygon' ? 'active' : ''}`}
          title="Inscribed polygon (Hexagon)"
          onClick={() => onSelectTool(tool === 'polygon' ? 'select' : 'polygon')}
        >
          <Icon name="polygon" size={17} />
        </button>
        <button type="button" className="ss-tool-btn" disabled title="Spline — post-V1 (backend: sketch.spline.*)">
          <Icon name="spline" size={17} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${tool === 'point' ? 'active' : ''}`}
          title="Point"
          onClick={() => onSelectTool(tool === 'point' ? 'select' : 'point')}
        >
          <Icon name="point" size={18} />
        </button>

        <div className="ss-tool-sep" />

        <button
          type="button"
          className={`ss-tool-btn ${construction ? 'active' : ''}`}
          title="Construction geometry toggle (Q)"
          onClick={onToggleConstruction}
        >
          <Icon name="construction" size={18} />
        </button>

        <div className="ss-tool-sep" />

        <button type="button" className="ss-tool-btn" disabled title="Trim — post-V1 (backend: sketch.trim)">
          <Icon name="trim" size={17} />
        </button>
        <button type="button" className="ss-tool-btn" disabled title="Offset — post-V1 (backend: sketch.offset)">
          <Icon name="offset" size={17} />
        </button>
        <button
          type="button"
          className={`ss-tool-btn ${tool === 'dimension' ? 'active' : ''}`}
          title="Dimension (D) — click any sketch curve"
          onClick={() => onSelectTool(tool === 'dimension' ? 'select' : 'dimension')}
        >
          <Icon name="dimension" size={18} />
        </button>

        <div className="ss-tool-group">
          <button
            type="button"
            className="ss-tool-btn"
            title="Constraints"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Coincident', shortcut: 'I', onClick: () => onConstraint('sketch.constraint.coincident', 'Coincident') },
                { label: 'Concentric', shortcut: 'Shift+O', onClick: () => onConstraint('sketch.constraint.concentric', 'Concentric') },
                { label: 'Parallel', shortcut: 'B', onClick: () => onConstraint('sketch.constraint.parallel', 'Parallel') },
                { label: 'Tangent', shortcut: 'T', onClick: () => onConstraint('sketch.constraint.tangent', 'Tangent') },
                { label: 'Horizontal', shortcut: 'H', onClick: () => onConstraint('sketch.constraint.horizontal', 'Horizontal') },
                { label: 'Vertical', shortcut: 'V', onClick: () => onConstraint('sketch.constraint.vertical', 'Vertical') },
                { label: 'Perpendicular', shortcut: 'Shift+L', onClick: () => onConstraint('sketch.constraint.perpendicular', 'Perpendicular') },
                { label: 'Equal', shortcut: 'E', onClick: () => onConstraint('sketch.constraint.equal', 'Equal') },
                { label: 'Midpoint', shortcut: 'Shift+M', onClick: () => onConstraint('sketch.constraint.midpoint', 'Midpoint') },
                { label: 'Symmetric', shortcut: 'Shift+Q', onClick: () => onConstraint('sketch.constraint.symmetry', 'Symmetric') },
                { label: 'Fix', shortcut: 'Shift+J', onClick: () => onConstraint('sketch.constraint.fix', 'Fix') },
                { separator: true, label: '' },
                { label: 'Pierce', shortcut: 'Shift+G', disabled: true, tooltip: 'SolidCraft gap' },
                { label: 'Flow (G3)', disabled: true, tooltip: 'SolidCraft gap' },
              ])
            }
          >
            <Icon name="constraint" size={18} />
          </button>
          <button
            type="button"
            className="ss-split-arrow"
            title="Constraints menu"
            onClick={(e) =>
              showDropdown(e, [
                { label: 'Coincident', shortcut: 'I', onClick: () => onConstraint('sketch.constraint.coincident', 'Coincident') },
                { label: 'Horizontal', shortcut: 'H', onClick: () => onConstraint('sketch.constraint.horizontal', 'Horizontal') },
                { label: 'Vertical', shortcut: 'V', onClick: () => onConstraint('sketch.constraint.vertical', 'Vertical') },
                { label: 'Perpendicular', shortcut: 'Shift+L', onClick: () => onConstraint('sketch.constraint.perpendicular', 'Perpendicular') },
                { label: 'Parallel', shortcut: 'B', onClick: () => onConstraint('sketch.constraint.parallel', 'Parallel') },
                { label: 'Tangent', shortcut: 'T', onClick: () => onConstraint('sketch.constraint.tangent', 'Tangent') },
                { label: 'Equal', shortcut: 'E', onClick: () => onConstraint('sketch.constraint.equal', 'Equal') },
              ])
            }
          >
            <Icon name="chevronDown" size={11} />
          </button>
        </div>
      </div>

      <button type="button" className="ss-search-trigger" title="Search tools (Alt+C)" onClick={onOpenSearch}>
        <span>Search tools…</span>
        <span className="ss-kbd">alt c</span>
      </button>
    </div>
  );
};
