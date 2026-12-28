import React from 'react';
import { Icon } from '../icons';
import { keyOf } from '../keys';
import type { DialogKind } from '../types';

const PANELS: Array<{ icon: string; tip: string; kind?: DialogKind }> = [
  { icon: 'appearance', tip: 'Appearances', kind: 'appearances' },
  { icon: 'config', tip: 'Configurations (planned: SolidCraft supports them)' },
  { icon: 'variable', tip: 'Variable table', kind: 'variables' },
];
const ANALYSIS: typeof PANELS = [
  { icon: 'measure', tip: `Measure (${keyOf('measure')})`, kind: 'measure' },
  { icon: 'section', tip: `Section view (${keyOf('section')})`, kind: 'sectionView' },
  { icon: 'mass', tip: 'Mass and section properties', kind: 'massProps' },
];

/** Panel buttons that float over the right edge of the view, and the measuring ones at the bottom right. */
export const RightRail: React.FC<{ active: DialogKind | null; onOpen: (kind: DialogKind) => void }> = ({ active, onOpen }) => {
  const button = (p: (typeof PANELS)[number]) => (
    <button key={p.icon} type="button" className={p.kind && active === p.kind ? 'active' : ''} title={p.tip} disabled={!p.kind} onClick={() => p.kind && onOpen(p.kind)}>
      <Icon name={p.icon} size={17} />
    </button>
  );
  return (
    <>
      <div className="ss-right-rail" aria-label="Panels">
        {PANELS.map(button)}
      </div>
      <div className="ss-analysis" aria-label="Analysis">
        {ANALYSIS.map(button)}
      </div>
    </>
  );
};
