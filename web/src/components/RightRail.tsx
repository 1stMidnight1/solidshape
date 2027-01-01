import React from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { tipOf } from '../keys';
import type { DialogKind } from '../types';

const PANELS: Array<{ icon: string; tip: string; kind?: DialogKind; id?: string }> = [
  { icon: 'appearance', tip: 'Appearances', kind: 'appearances' },
  { icon: 'config', tip: 'Configurations', kind: 'configurations' },
  { icon: 'variable', tip: 'Variable table', kind: 'variables' },
];
const ANALYSIS: typeof PANELS = [
  { icon: 'measure', tip: 'Measure', kind: 'measure' },
  { icon: 'section', tip: 'Section view', kind: 'sectionView', id: 'section' },
  { icon: 'mass', tip: 'Mass and section properties', kind: 'massProps' },
];

/** Panel buttons that float over the right edge of the view, and the measuring ones at the bottom right. */
const RightRailView: React.FC<{ active: DialogKind | null; side: DialogKind | null; onOpen: (kind: DialogKind) => void }> = ({ active, side, onOpen }) => {
  const button = (p: (typeof PANELS)[number]) => (
    <button key={p.icon} type="button" className={p.kind && (active === p.kind || side === p.kind) ? 'active' : ''} title={tipOf(p.tip, p.id ?? p.kind ?? '')} disabled={!p.kind} onClick={() => p.kind && onOpen(p.kind)}>
      <Icon name={p.icon} size={17} />
    </button>
  );
  return (
    <>
      <div className={`ss-right-rail ${side ? 'docked' : ''}`} aria-label="Panels">
        {PANELS.map(button)}
      </div>
      <div className="ss-analysis" aria-label="Analysis">
        {ANALYSIS.map(button)}
      </div>
    </>
  );
};
export const RightRail = steady(RightRailView);
