/** What a row of the feature list stands for. */
import type { AppState, SelectionItem, TimelineItem } from '../types';
import { planeItem } from '../viewer/pick';

/** Curve features are sketches in space for the engine, but have a dialog of their own. */
export const isCurve = (t: TimelineItem) => t.kind === 'sketch' && Boolean(t.ui) && t.ui!.kind !== 'sketch' && t.ui!.kind !== 'decal';
export const isSketch = (t: TimelineItem) => isCurve(t) || t.ui?.kind === 'decal' ? false : t.kind === 'sketch' || /sketch/i.test(String(t.type || t.command || ''));
export const isPlane = (t: TimelineItem) => t.kind === 'construction_plane';

/** What clicking a feature row selects. */
export function rowItem(t: TimelineItem): SelectionItem {
  if (isPlane(t)) return planeItem(t.name);
  if (isSketch(t) || isCurve(t)) return { kind: 'sketch', id: String(t.id), label: t.name, sketch: t.id, feature: t.id, ...(isCurve(t) ? { space: true } : {}) };
  return { kind: 'feature', id: t.name, label: t.name, feature: t.id };
}

/** Whether anything comes after the sketch that is being edited and could be built on it. */
export const isUsed = (state: AppState) => {
  const own = state.timeline.findIndex((t) => t.id === state.activeSketch);
  return own >= 0 && state.timeline.slice(own + 1).some((t) => !t.auto);
};
