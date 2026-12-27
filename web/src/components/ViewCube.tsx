import React from 'react';
import { Icon } from '../icons';
import type { MenuEntry, VisualStyle } from '../types';

export type CameraPreset =
  | 'iso'
  | 'dimetric'
  | 'trimetric'
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'fit'
  | 'normalTo';

interface ViewCubeProps {
  yawDeg: number;
  pitchDeg: number;
  perspective: boolean;
  visualStyle: VisualStyle;
  sectionEnabled: boolean;
  orientNormalOnSketch: boolean;
  onPreset: (preset: CameraPreset) => void;
  onOrbitDelta: (dYawDeg: number, dPitchDeg: number) => void;
  onTogglePerspective: () => void;
  onSetVisualStyle: (style: VisualStyle) => void;
  onToggleSection: () => void;
  onToggleOrientNormal: () => void;
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

export const ViewCube: React.FC<ViewCubeProps> = ({
  yawDeg,
  pitchDeg,
  perspective,
  visualStyle,
  sectionEnabled,
  orientNormalOnSketch,
  onPreset,
  onOrbitDelta,
  onTogglePerspective,
  onSetVisualStyle,
  onToggleSection,
  onToggleOrientNormal,
  onOpenMenu,
}) => {
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onOpenMenu(r.right - 210, r.bottom + 3, [
      { label: 'Isometric', shortcut: 'Shift+7', onClick: () => onPreset('iso') },
      { label: 'Dimetric', onClick: () => onPreset('dimetric') },
      { label: 'Trimetric', onClick: () => onPreset('trimetric') },
      { separator: true, label: '' },
      { label: 'Zoom to fit', shortcut: 'F', onClick: () => onPreset('fit') },
      { label: 'Normal to selection', shortcut: 'N', onClick: () => onPreset('normalTo') },
      { separator: true, label: '' },
      { label: 'Perspective view', checked: perspective, onClick: onTogglePerspective },
      {
        label: 'Orient normal to sketch on edit',
        checked: orientNormalOnSketch,
        onClick: onToggleOrientNormal,
      },
      { separator: true, label: '' },
      {
        label: 'Shaded with edges',
        checked: visualStyle === 'shadedEdges',
        onClick: () => onSetVisualStyle('shadedEdges'),
      },
      {
        label: 'Shaded without edges',
        checked: visualStyle === 'shaded',
        onClick: () => onSetVisualStyle('shaded'),
      },
      {
        label: 'Wireframe / Hidden edges',
        checked: visualStyle === 'wireframe',
        onClick: () => onSetVisualStyle('wireframe'),
      },
      { separator: true, label: '' },
      { label: 'Section view…', checked: sectionEnabled, onClick: onToggleSection },
    ]);
  };

  return (
    <div className="ss-viewcube-container" onContextMenu={(e) => e.preventDefault()}>
      <div className="ss-vc-grid">
        <button type="button" className="ss-vc-arrow up" title="Orbit up" onClick={() => onOrbitDelta(0, -18)}>
          <Icon name="arrowUp" size={12} />
        </button>
        <button type="button" className="ss-vc-arrow down" title="Orbit down" onClick={() => onOrbitDelta(0, 18)}>
          <Icon name="arrowDown" size={12} />
        </button>
        <button type="button" className="ss-vc-arrow left" title="Orbit left" onClick={() => onOrbitDelta(-24, 0)}>
          <Icon name="arrowLeft" size={12} />
        </button>
        <button type="button" className="ss-vc-arrow right" title="Orbit right" onClick={() => onOrbitDelta(24, 0)}>
          <Icon name="arrowRight" size={12} />
        </button>
        <button type="button" className="ss-vc-arrow ccw" title="Rotate CCW" onClick={() => onOrbitDelta(-90, 0)}>
          <Icon name="rotateCcw" size={11} />
        </button>
        <button type="button" className="ss-vc-arrow cw" title="Rotate CW" onClick={() => onOrbitDelta(90, 0)}>
          <Icon name="rotateCw" size={11} />
        </button>

        <div className="ss-vc-cube-stage">
          <div
            className="ss-vc-cube"
            style={{ transform: `rotateX(${-pitchDeg}deg) rotateY(${-yawDeg}deg)` }}
          >
            <button type="button" className="ss-vc-face ss-vc-front" onClick={() => onPreset('front')}>Front</button>
            <button type="button" className="ss-vc-face ss-vc-back" onClick={() => onPreset('back')}>Back</button>
            <button type="button" className="ss-vc-face ss-vc-right" onClick={() => onPreset('right')}>Right</button>
            <button type="button" className="ss-vc-face ss-vc-left" onClick={() => onPreset('left')}>Left</button>
            <button type="button" className="ss-vc-face ss-vc-top" onClick={() => onPreset('top')}>Top</button>
            <button type="button" className="ss-vc-face ss-vc-bottom" onClick={() => onPreset('bottom')}>Bottom</button>
          </div>
        </div>
      </div>

      <button type="button" className="ss-vc-menu-trigger" title="Camera and display options" onClick={openMenu}>
        <Icon name="cube" size={13} />
        <Icon name="chevronDown" size={11} />
      </button>
    </div>
  );
};
