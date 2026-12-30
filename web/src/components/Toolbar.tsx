import React from 'react';
import { steady } from '../steady';
import { Icon } from '../icons';
import { keyOf, tipOf } from '../keys';
import { useSettings } from '../settings';
import {
  BARS,
  arranged,
  assemblyTools,
  barOf,
  drawingTools,
  groupOf,
  history,
  isStandard,
  layoutLabel,
  roomy,
  partTools,
  setBar,
  sketchTools,
  takeLayout,
  tipFor,
  type AssemblyProps,
  type BarId,
  type DrawingProps,
  type PartProps,
  type Row,
  type Shared,
  type SketchProps,
} from '../toolbars';
import type { DialogKind, MenuEntry, SketchTool } from '../types';
import { Arrange } from './Arrange';

/** What every toolbar needs besides its tools. */
export interface ToolbarProps extends Shared {
  onOpenMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  onSearch: () => void;
  /** Opens the settings of the toolbars. */
  onCustomize: () => void;
}

/** One row of tools. Button, arrow and gap widths are Onshape's, so tools sit where its users expect them. */
const Toolbar: React.FC<Pick<ToolbarProps, 'onOpenMenu' | 'onSearch' | 'onCustomize'> & { name: string; bar?: BarId; tools: Row[] }> = ({ name, bar, tools, onOpenMenu, onSearch, onCustomize }) => {
  const s = useSettings();
  const [open, setOpen] = React.useState(-1);
  const place = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [arranging, setArranging] = React.useState(false);
  React.useEffect(() => {
    if (open < 0) return;
    const shut = () => setOpen(-1);
    window.addEventListener('pointerdown', shut);
    window.addEventListener('keydown', shut);
    return () => {
      window.removeEventListener('pointerdown', shut);
      window.removeEventListener('keydown', shut);
    };
  }, [open]);
  React.useLayoutEffect(() => {
    const el = place.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [arranging]);
  React.useEffect(() => {
    if (!arranging) return;
    const key = (e: KeyboardEvent) => {
      // A window or menu above it goes first.
      if (e.key !== 'Escape' || document.querySelector('.ss-modal-backdrop, .ss-menu')) return;
      e.stopPropagation();
      setArranging(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [arranging]);

  const menu = (e: React.MouseEvent) => {
    if (!bar) return;
    e.preventDefault();
    const layout = (l: string): MenuEntry => ({ label: layoutLabel(s, l), checked: s.layout === l, onClick: () => takeLayout(l) });
    onOpenMenu(e.clientX, e.clientY, [
      arranging ? { label: 'Done rearranging', onClick: () => setArranging(false) } : { label: 'Rearrange toolbar', onClick: () => setArranging(true) },
      {
        label: 'Restore to default',
        disabled: isStandard(s, bar),
        onClick: () => window.confirm(`Restore the ${BARS.find((b) => b.id === bar)!.label} toolbar to its default layout?`) && setBar(bar, null),
      },
      { separator: true, label: '' },
      { label: 'Layout', menu: ['', ...s.layouts.map((l) => l.name)].map(layout) },
      { label: 'Customize toolbars…', onClick: onCustomize },
    ]);
  };

  if (bar && arranging)
    return (
      <div className="ss-tools arranging" role="toolbar" aria-label={name} onContextMenu={menu}>
        <Arrange bar={bar} ids={barOf(s, bar)} onChange={(ids) => setBar(bar, ids)} />
        <button type="button" className="search" title="Adds a divider to the end of the toolbar" onClick={() => setBar(bar, [...barOf(s, bar), '|'])}>
          Add divider
        </button>
        <button type="button" className="search" onClick={onCustomize}>
          Add tools…
        </button>
        <button type="button" className="search done" onClick={() => setArranging(false)}>
          Done
        </button>
      </div>
    );
  return (
    <div ref={place} className="ss-tools" role="toolbar" aria-label={name} onContextMenu={menu}>
      {(bar ? roomy(arranged(tools, barOf(s, bar)), width) : tools).map((t, i) =>
        t === '|' ? (
          <span key={i} className="gap" />
        ) : (
          <span key={t.id} className={`split ${t.active || open === i ? 'active' : ''}`}>
            <button type="button" className={`tool ${t.active ? 'active' : ''} ${t.label ? 'wide' : ''}`} title={tipFor(t)} disabled={t.off} onClick={t.run}>
              <Icon name={t.icon} size={20} />
              {t.label ? <span>{t.label}</span> : null}
            </button>
            {t.menu ? (
              <button
                type="button"
                className="more"
                title={`More ${t.name.toLowerCase()} tools`}
                onClick={(e) => {
                  const r = e.currentTarget.previousElementSibling!.getBoundingClientRect();
                  setOpen(i);
                  onOpenMenu(
                    r.left - 1,
                    r.bottom + 2,
                    t.menu!.map((m) => (m.separator ? m : { ...m, checked: false, tall: true, icon: m.icon ?? t.icon }))
                  );
                }}
              >
                <i />
              </button>
            ) : null}
          </span>
        )
      )}
      <button type="button" className="search" title={tipOf('Search tools', 'search')} onClick={onSearch}>
        Search tools…{' '}
        {keyOf('search')?.split('+').map((k) => (
          <kbd key={k}>{k}</kbd>
        ))}
      </button>
    </div>
  );
};

/** Undo, redo and search only. */
export const PlainToolbar = steady<ToolbarProps & { name: string }>((p) => <Toolbar {...p} tools={history(p)} />);

export const FeatureToolbar = steady<ToolbarProps & PartProps>((p) => {
  // The pattern tool stays the one used last.
  const s = useSettings();
  const [pattern, setPattern] = React.useState<DialogKind>('linearPattern');
  React.useEffect(() => {
    if (p.active === 'linearPattern' || p.active === 'circularPattern') setPattern(p.active);
  }, [p.active]);
  return <Toolbar {...p} name="Part Studio features" bar="part" tools={partTools(p, pattern, { fill: s.experimental && s.fillPattern, threads: s.experimental && s.advancedThreads, belt: s.experimental && s.belt, layout: s.experimental && s.autoLayout, gear: s.experimental && s.spurGear })} />;
});

export const AssemblyToolbar = steady<ToolbarProps & AssemblyProps>((p) => <Toolbar {...p} name="Assembly tools" bar="assembly" tools={assemblyTools(p)} />);

export const DrawingToolbar = steady<ToolbarProps & DrawingProps>((p) => <Toolbar {...p} name="Drawing tools" bar="drawing" tools={drawingTools(p)} />);

export const SketchToolbar = steady<ToolbarProps & SketchProps>((p) => {
  const s = useSettings();
  // A button with a menu becomes the tool last chosen from it.
  const [last, setLast] = React.useState<Record<string, SketchTool>>({});
  React.useEffect(() => {
    const row = groupOf(p.tool);
    if (row >= 0) setLast((l) => ({ ...l, [row]: p.tool }));
  }, [p.tool]);
  return <Toolbar {...p} name="Sketch tools" bar="sketch" tools={sketchTools(p, last, s.experimental && s.autoConstrain)} />;
});
