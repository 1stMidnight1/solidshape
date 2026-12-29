import { settings, type Settings } from '../settings';

type Drag = 'orbit' | 'pan' | 'zoom';
interface Scheme {
  label: string;
  /** Dragging with the middle button: alone, with Shift, with Ctrl. */
  middle: [Drag, Drag, Drag];
}
export const SCHEMES: Record<Settings['mouse'], Scheme> = {
  onshape: { label: 'Onshape', middle: ['pan', 'pan', 'pan'] },
  solidworks: { label: 'SolidWorks', middle: ['orbit', 'zoom', 'pan'] },
  fusion: { label: 'Fusion, Inventor, AutoCAD', middle: ['pan', 'orbit', 'pan'] },
  blender: { label: 'Blender', middle: ['orbit', 'pan', 'zoom'] },
};

/** What a drag does to the view, if anything. The right button and Shift work in every scheme, for want of a middle button on laptops. */
export function dragOf(e: { button: number; ctrlKey: boolean; shiftKey: boolean }): Drag | null {
  if (e.button === 2) return e.ctrlKey || e.shiftKey ? 'pan' : 'orbit';
  if (e.button === 1) return SCHEMES[settings().mouse].middle[e.shiftKey ? 1 : e.ctrlKey ? 2 : 0];
  return e.button === 0 && e.shiftKey ? 'pan' : null;
}

/** The ways to rotate, pan and zoom in a scheme, in words. */
export function gesturesOf(mouse: Settings['mouse'], scroll: Settings['scroll']): Array<[what: string, how: string]> {
  const { middle } = SCHEMES[mouse];
  const by = (d: Drag) => ['Middle-drag', 'Shift + middle-drag', 'Ctrl + middle-drag'].filter((_, i) => middle[i] === d && (i === 0 || middle[0] !== d));
  return [
    ['Rotate', ['Right-drag', ...by('orbit')].join(', ')],
    ['Pan', [...by('pan'), 'Ctrl + right-drag', 'Shift + drag', ...(scroll === 'pan' ? ['Scroll'] : [])].join(', ')],
    ['Zoom', [scroll === 'zoom' ? 'Scroll' : 'Ctrl + scroll', 'Pinch', ...by('zoom')].join(', ')],
  ];
}

/** How a turn of the wheel moves or zooms the view; `zoom` is in wheel units, towards the model if positive. */
export function wheelOf(e: WheelEvent): { pan: [number, number] | null; zoom: number } {
  const { scroll, reverseZoom, zoomSpeed } = settings();
  const unit = e.deltaMode === 1 ? 30 : 1;
  // A trackpad pinch arrives as a wheel event with Ctrl held and small deltas; it always goes the way of the fingers.
  if (scroll === 'pan' && !e.ctrlKey) return { pan: [-e.deltaX * unit, -e.deltaY * unit], zoom: 0 };
  return { pan: null, zoom: -e.deltaY * unit * zoomSpeed * (reverseZoom && !e.ctrlKey ? -1 : 1) };
}
