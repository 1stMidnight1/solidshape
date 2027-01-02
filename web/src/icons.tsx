import React from 'react';

interface IconProps {
  name: string;
  size?: number;
  className?: string;
}

/** The signs of the constraints, drawn around 0, 0. */
export const GLYPHS: Record<string, string> = {
  coincident: 'M-4 4L4 -4M0 0L4 4M-0.9 -0.9h1.8v1.8h-1.8Z',
  horizontal: 'M-4 0H4',
  vertical: 'M0 -4V4',
  parallel: 'M-4.5 -2.5L2 4M-2 -4L4.5 2.5',
  perpendicular: 'M-4 4H4M0 4V-4',
  equal: 'M-3.5 -1.6H3.5M-3.5 1.6H3.5',
  tangent: 'M-4 -3.5H4M-3 0.5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
  midpoint: 'M-4 3H4L0 -3Z',
  concentric: 'M-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M-1.6 0a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0',
  symmetric: 'M0 -4V4M-3.6 -2V2M3.6 -2V2',
  fix: 'M-3 -3H3M0 -3V1M-3 4L0 1L3 4',
  normal: 'M-4.5 2.5C-2 -0.5 2 -0.5 4.5 2.5M0 0.2V-4.5M0 -2.2H2.2V0.4',
  pierce: 'M-4.5 1.5L-1 -2H4.5L1 1.5ZM0 -4.5V-0.4M0 1.8V4.5',
  curvature: 'M-4.5 3.5C-4.5 -1 -1.5 -3 4.5 -3M-4.5 0.5L-2.8 1.4M-1.5 -3.6L-0.9 -1.6M3 -4.5V-2.2',
};
export const glyphPath = (name: string) => GLYPHS[Object.keys(GLYPHS).find((k) => name.toLowerCase().startsWith(k.slice(0, 6))) ?? 'coincident'];

/**
 * Original geometric SVG icons for solidshape (zero Onshape or SolidCraft artwork).
 */
export const Icon: React.FC<IconProps> = ({ name, size = 18, className }) => {
  const s = { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, className };

  if (name.startsWith('c.')) return <svg {...s} viewBox="-6.6 -6.6 13.2 13.2" strokeWidth={1}><path d={glyphPath(name.slice(2))} /></svg>;
  switch (name) {
    case 'brand':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" strokeWidth=".8" strokeLinejoin="round" className={className}>
          {['var(--ss-accent)', 'currentColor', 'currentColor'].map((color, i) => (
            <path key={i} fill={color} stroke={color} d="M12 12.6L6.5 9.4L11.3 6.6V4.5H9.5L12 1.5L14.5 4.5H12.7V6.6L17.5 9.4Z" transform={`rotate(${i * 120} 12 14.3)`} />
          ))}
        </svg>
      );
    case 'menu':
      return <svg {...s}><path d="M3 5h14M3 10h14M3 15h14" /></svg>;
    case 'undo':
      return <svg {...s}><path d="M7 5 3 9l4 4" /><path d="M3 9h9a4 4 0 0 1 0 8h-2" /></svg>;
    case 'redo':
      return <svg {...s}><path d="m13 5 4 4-4 4" /><path d="M17 9H8a4 4 0 0 0 0 8h2" /></svg>;
    case 'chevronDown':
      return <svg {...s}><path d="m5.5 7.5 4.5 5 4.5-5" /></svg>;
    case 'chevronRight':
      return <svg {...s}><path d="m7.5 5.5 5 4.5-5 4.5" /></svg>;
    case 'chevronLeft':
      return <svg {...s}><path d="m12.5 5.5-5 4.5 5 4.5" /></svg>;
    case 'host':
      return <svg {...s}><rect x="3" y="3.5" width="14" height="5.6" rx="1" /><rect x="3" y="11" width="14" height="5.6" rx="1" /><path d="M6 6.3h.01M6 13.8h.01M9.5 6.3h4.5M9.5 13.8h4.5" /></svg>;
    case 'mouse':
      return <svg {...s}><rect x="5.5" y="2.5" width="9" height="15" rx="4.5" /><path d="M10 5.5v3" /></svg>;
    case 'toolbar':
      return <svg {...s}><rect x="2" y="6" width="16" height="8" rx="1.5" /><path d="M5.2 9h2v2h-2zM9 9h2v2H9zM12.8 9h2v2h-2z" /></svg>;
    case 'flask':
      return <svg {...s}><path d="M7.5 2.5h5M8.5 2.5v5l-4.6 8a1.3 1.3 0 0 0 1.1 2h10a1.3 1.3 0 0 0 1.1-2l-4.6-8v-5M6.2 12.5h7.6" /></svg>;
    case 'keyboard':
      return <svg {...s}><rect x="2" y="5" width="16" height="10" rx="1.5" /><path d="M5 8h.01M8.3 8h.01M11.7 8h.01M15 8h.01M6.5 12h7" /></svg>;
    case 'client':
      return <svg {...s}><rect x="4" y="4" width="12" height="8.5" rx="1" /><path d="M2 15.5h16" /></svg>;
    case 'arrowRight':
      return <svg {...s}><path d="M3 10h13M11.5 5.5 16 10l-4.5 4.5" /></svg>;
    case 'caret':
      return <svg {...s} fill="currentColor" stroke="none"><path d="M2.5 6h15L10 15.5Z" /></svg>;
    case 'check':
      return <svg {...s} strokeWidth={2.2}><path d="m4 10.5 4 4 8-9" /></svg>;
    case 'x':
      return <svg {...s} strokeWidth={2}><path d="m5 5 10 10M15 5 5 15" /></svg>;
    case 'plus':
      return <svg {...s}><path d="M10 4v12M4 10h12" /></svg>;
    case 'search':
      return <svg {...s}><circle cx="9" cy="9" r="5" /><path d="m13 13 4 4" /></svg>;
    case 'filter':
      return <svg {...s}><path d="M3 4h14l-5.5 6.5V16l-3-1.5v-4L3 4Z" /></svg>;
    case 'eye':
      return <svg {...s}><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Z" /><circle cx="10" cy="10" r="2.2" /></svg>;
    case 'eyeOff':
      return <svg {...s}><path d="M3 3l14 14M6.5 6.5C4.2 7.8 2 10 2 10s3 5 8 5c1.5 0 2.8-.4 3.9-1M9.2 5.1c.3 0 .5-.1.8-.1 5 0 8 5 8 5s-1 1.7-2.8 3.2" /></svg>;
    case 'pencil':
      return <svg {...s}><path d="m3.5 16.5.9-3.7L13.6 3.6l2.8 2.8-9.2 9.2-3.7.9ZM11.8 5.4l2.8 2.8" /></svg>;
    case 'lock':
      return <svg {...s}><rect x="4.5" y="9" width="11" height="7.5" rx="1" /><path d="M7 9V6.8a3 3 0 0 1 6 0V9" /></svg>;
    case 'folder':
      return <svg {...s}><path d="M2.5 5.5h5l1.5 2h8.5v8h-15v-10Z" /></svg>;
    case 'origin':
      return <svg {...s}><circle cx="10" cy="10" r="5" strokeOpacity="0.6" /><circle cx="10" cy="10" r="1.8" fill="currentColor" stroke="none" /></svg>;
    case 'plane':
      return <svg {...s}><path d="M3 13 7 6h10l-4 7H3Z" fill="currentColor" fillOpacity="0.16" /></svg>;
    case 'mesh':
      return <svg {...s}><path d="M10 3 17 7v6l-7 4-7-4V7Z" fill="currentColor" fillOpacity="0.14" /><path d="M3 7h14M3 7l7 10 7-10M3 13l7-10 7 10M3 13h14" strokeWidth={0.8} strokeOpacity="0.8" /></svg>;
    case 'convertMesh':
      return <svg {...s}><path d="M10 3 3 7v6l7 4M3 7h7M3 13h7M3 7l7 10M3 13l7-10" strokeWidth={1} strokeOpacity="0.8" /><path d="M10 3 17 7v6l-7 4Z" fill="var(--ss-accent)" fillOpacity="0.3" stroke="var(--ss-accent)" /></svg>;
    case 'reduceMesh':
      return <svg {...s}><path d="M3 4h7v12H3ZM3 10h7M3 4l7 6-7 6M10 4 3 10l7 6" strokeWidth={0.9} strokeOpacity="0.8" /><path d="M10 4h7v12h-7ZM10 16 17 4" stroke="var(--ss-accent)" /></svg>;
    case 'sectionStack':
      return <svg {...s}><path d="m3 13.5 7-3 7 3-7 3Z" fill="currentColor" fillOpacity="0.15" /><path d="m3 10 7-3 7 3-7 3Z" fill="currentColor" fillOpacity="0.15" /><path d="m3 6.5 7-3 7 3-7 3Z" fill="var(--ss-accent)" fillOpacity="0.3" stroke="var(--ss-accent)" /></svg>;
    case 'meshSection':
      return <svg {...s}><path d="M10 3 17 7v6l-7 4-7-4V7ZM3 7h14M3 7l7 10 7-10" strokeWidth={0.8} strokeOpacity="0.7" /><path d="M2.5 11.5c3-2.5 5 1.5 7.5 0s4.5-2 7.5 0" stroke="var(--ss-accent)" strokeWidth={1.9} /></svg>;
    case 'part':
      return <svg {...s}><path d="M10 3 17 7v6l-7 4-7-4V7l7-4Z" fill="currentColor" fillOpacity="0.18" /><path d="M3 7l7 4 7-4M10 11v6" /></svg>;
    case 'sketch':
      return <svg {...s}><rect x="3" y="4" width="14" height="12" rx="1" strokeDasharray="2.2 2" strokeOpacity="0.7" /><path d="m7 13 6-6m0 0h-3m3 0v3" stroke="var(--ss-accent)" /></svg>;
    case 'extrude':
      return <svg {...s}><path d="M4 13.5 10 17l6-3.5v-5L10 12 4 8.5v5Z" fill="currentColor" fillOpacity="0.18" /><path d="M4 8.5 10 5l6 3.5L10 12 4 8.5Z" /><path d="M10 2v3.5m0-3.5-2 2m2-2 2 2" stroke="var(--ss-accent)" /></svg>;
    case 'revolve':
      return <svg {...s}><path d="M10 3v14" strokeDasharray="2 2" strokeOpacity="0.7" /><path d="M13 6.5a5 5 0 1 1-6 0" /><path d="m14 5.5-1.5 1.5 2 .5" stroke="var(--ss-accent)" /></svg>;
    case 'sweep':
      return <svg {...s}><path d="M4 15c0-6 4-9 12-9" stroke="var(--ss-accent)" /><ellipse cx="5" cy="15" rx="2.5" ry="1.8" /><ellipse cx="15.5" cy="6" rx="1.6" ry="2.5" /></svg>;
    case 'loft':
      return <svg {...s}><ellipse cx="10" cy="5.5" rx="5.5" ry="2" /><ellipse cx="10" cy="14.5" rx="3.2" ry="1.5" /><path d="M4.5 5.5 6.8 14.5M15.5 5.5l-2.3 9" /></svg>;
    case 'thicken':
      return <svg {...s}><path d="M3 12 10 8l7 4-7 4-7-4Z" /><path d="M3 8.5 10 4.5l7 4" stroke="var(--ss-accent)" /><path d="M3 8.5v3.5M17 8.5v3.5M10 4.5V8" /></svg>;
    case 'fillet':
      return <svg {...s}><path d="M4 16V9a5 5 0 0 1 5-5h7" stroke="var(--ss-accent)" strokeWidth={1.8} /><path d="M4 16h12V4" strokeOpacity="0.45" /></svg>;
    case 'chamfer':
      return <svg {...s}><path d="M4 16V9l5-5h7" stroke="var(--ss-accent)" strokeWidth={1.8} /><path d="M4 16h12V4" strokeOpacity="0.45" /></svg>;
    case 'draft':
      return <svg {...s}><path d="M5 16 7 4h6l2 12H5Z" fill="currentColor" fillOpacity="0.16" /></svg>;
    case 'rib':
      return <svg {...s}><path d="M3 16h14M4 16V6l10 10" /><path d="M7 16V9" stroke="var(--ss-accent)" /></svg>;
    case 'shell':
      return <svg {...s}><rect x="3" y="4" width="14" height="12" rx="1" /><rect x="6" y="7" width="8" height="6" stroke="var(--ss-accent)" /></svg>;
    case 'hole':
      return <svg {...s}><rect x="3" y="4" width="14" height="12" rx="1" fill="currentColor" fillOpacity="0.12" /><circle cx="10" cy="10" r="3" stroke="var(--ss-accent)" /></svg>;
    case 'thread':
      return <svg {...s}><rect x="6" y="3" width="8" height="14" rx="1" /><path d="m6 6 8 2m-8 2 8 2m-8 2 8 2" stroke="var(--ss-accent)" /></svg>;
    case 'patternLinear':
      return <svg {...s}><rect x="3" y="3" width="5" height="5" /><rect x="12" y="3" width="5" height="5" stroke="var(--ss-accent)" /><rect x="3" y="12" width="5" height="5" stroke="var(--ss-accent)" /><rect x="12" y="12" width="5" height="5" stroke="var(--ss-accent)" /></svg>;
    case 'patternFill':
      return <svg {...s}><path d="M2.5 3h15v14h-15Z" strokeOpacity="0.45" /><circle cx="6.5" cy="6.6" r="1.4" /><g stroke="var(--ss-accent)"><circle cx="11" cy="6.6" r="1.4" /><circle cx="8.8" cy="10.4" r="1.4" /><circle cx="13.3" cy="10.4" r="1.4" /><circle cx="6.5" cy="14" r="1.4" /><circle cx="11" cy="14" r="1.4" /></g></svg>;
    case 'autoLayout':
      return <svg {...s}><path d="M2.5 3h15v14h-15Z" strokeOpacity="0.45" /><path d="M5 14.5v-9h3v6h4v3Z" /><g stroke="var(--ss-accent)"><path d="M10.5 5.5h4.5v3h-4.5Z" /><circle cx="14" cy="12.5" r="1.6" /></g></svg>;
    case 'threadPlus':
      return <svg {...s}><rect x="3" y="3" width="8" height="14" rx="1" /><path d="m3 6 8 2m-8 2 8 2m-8 2 8 2M15.5 4v5M13 6.5h5" stroke="var(--ss-accent)" /></svg>;
    case 'belt':
      return <svg {...s}><circle cx="5.5" cy="12" r="1.7" /><circle cx="14" cy="8.500" r="2.6" /><path d="M4 8.800 12.200 3.700a5 5 0 1 1 1.600 9.800L6.100 15.700A3.700 3.700 0 0 1 4 8.800Z" stroke="var(--ss-accent)" /></svg>;
    case 'spurGear':
      return <svg {...s}><path d="M8.6 4.6L8.9 2.3L11.1 2.3L11.4 4.6L12.8 5.2L14.7 3.8L16.2 5.3L14.8 7.2L15.4 8.6L17.7 8.9L17.7 11.1L15.4 11.4L14.8 12.8L16.2 14.7L14.7 16.2L12.8 14.8L11.4 15.4L11.1 17.7L8.9 17.7L8.6 15.4L7.2 14.8L5.3 16.2L3.8 14.7L5.2 12.8L4.6 11.4L2.3 11.1L2.3 8.9L4.6 8.6L5.2 7.2L3.8 5.3L5.3 3.8L7.2 5.2Z" fill="currentColor" fillOpacity="0.14" /><circle cx="10" cy="10" r="2.4" stroke="var(--ss-accent)" /></svg>;
    case 'patternCircular':
      return <svg {...s}><circle cx="10" cy="4" r="1.8" /><circle cx="15.2" cy="13" r="1.8" stroke="var(--ss-accent)" /><circle cx="4.8" cy="13" r="1.8" stroke="var(--ss-accent)" /><circle cx="10" cy="10.5" r="5.5" strokeDasharray="2 2" strokeOpacity="0.45" /></svg>;
    case 'mirror':
      return <svg {...s}><path d="M10 3v14" strokeDasharray="2 2" /><path d="M3 14 7.5 6v8H3Z" /><path d="M17 14 12.5 6v8H17Z" stroke="var(--ss-accent)" /></svg>;
    case 'boolean':
      return <svg {...s}><circle cx="8" cy="10" r="5" fill="currentColor" fillOpacity="0.14" /><circle cx="12.5" cy="10" r="5" stroke="var(--ss-accent)" /></svg>;
    case 'split':
      return <svg {...s}><rect x="3" y="5" width="14" height="10" rx="1" /><path d="M10 2.5v15" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'transform':
      return <svg {...s}><path d="M10 3v14M3 10h14M10 3l-2 2m2-2 2 2M10 17l-2-2m2 2 2-2M3 10l2-2m-2 2 2 2M17 10l-2-2m2 2-2 2" /></svg>;
    case 'compositePart':
      return <svg {...s}><path d="M5 2.8H2.8v14.4H5M15 2.8h2.2v14.4H15" /><path d="M10 4.5 13.4 6.3v3.6L10 11.7 6.6 9.9V6.3ZM6.6 6.3 10 8.1l3.4-1.8M10 8.1v3.6" /><path d="M7 15h6" /></svg>;
    case 'derived':
      return <svg {...s}><path d="M3 4.5h6v6H3Z" /><path d="M11 9.5h6v6h-6Z" stroke="var(--ss-accent)" /><path d="M6 13v2.5h2.4M7 13.8l1.6 1.7L7 17.2" /></svg>;
    case 'insertParts':
      return <svg {...s}><path d="M8 3.5 13 6.300v5.400L8 14.500 3 11.700V6.300Z" fill="currentColor" fillOpacity="0.18" /><path d="M3 6.300 8 9l5-2.700M8 9v5.500" /><path d="M15 12v6M12 15h6" stroke="var(--ss-accent)" strokeWidth={1.8} /></svg>;
    case 'jointRigid':
      return <svg {...s}><path d="M3 4h7v6H3Z" fill="currentColor" fillOpacity="0.18" /><path d="M10 10h7v6h-7Z" fill="currentColor" fillOpacity="0.18" /><path d="m7.500 12.500 5-5" stroke="var(--ss-accent)" strokeWidth={2} /><circle cx="7.500" cy="12.500" r="1.200" stroke="var(--ss-accent)" /><circle cx="12.500" cy="7.500" r="1.200" stroke="var(--ss-accent)" /></svg>;
    case 'jointRevolute':
      return <svg {...s}><path d="M10 3v14" strokeDasharray="2.500 2" /><ellipse cx="10" cy="11" rx="4" ry="2" fill="currentColor" fillOpacity="0.18" /><path d="M16.500 8.500c1 3.500-2.500 6-6.500 6S2.500 12 3.500 8.500" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="m1.900 10.300 1.600-2 2 1.500" stroke="var(--ss-accent)" /></svg>;
    case 'jointSlider':
      return <svg {...s}><path d="M3 12h14v4H3Z" fill="currentColor" fillOpacity="0.18" /><path d="M7 7.500h6V12H7Z" /><path d="M4 4.500h12m0 0-2-1.800m2 1.800-2 1.800M4 4.500l2-1.800M4 4.500l2 1.800" stroke="var(--ss-accent)" /></svg>;
    case 'jointCylindrical':
      return <svg {...s}><path d="M6.500 6v9c0 1 1.500 2 3.500 2s3.500-1 3.500-2V6" fill="currentColor" fillOpacity="0.18" /><ellipse cx="10" cy="6" rx="3.500" ry="1.600" /><path d="M17 4v11m0-11-1.600 1.800M17 4l1.600 1.800M17 15l-1.600-1.800M17 15l1.600-1.800" stroke="var(--ss-accent)" /><path d="M3.800 9.500c-1.600 2 .2 4 1.600 4.500" stroke="var(--ss-accent)" /></svg>;
    case 'jointPinSlot':
      return <svg {...s}><rect x="2.500" y="6.500" width="15" height="7" rx="3.500" fill="currentColor" fillOpacity="0.18" /><circle cx="7" cy="10" r="2" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="M10.500 10h4m0 0-1.500-1.500M14.500 10 13 11.500" stroke="var(--ss-accent)" /></svg>;
    case 'jointPlanar':
      return <svg {...s}><path d="M2.500 13 8 8h9.500L12 13Z" fill="currentColor" fillOpacity="0.18" /><path d="M10 10.500V3M10 3 8.400 4.800M10 3l1.600 1.800" strokeOpacity="0.6" /><path d="M5.500 16.500h9m0 0L13 15m1.500 1.500L13 18M5.500 16.500 7 15m-1.500 1.500L7 18" stroke="var(--ss-accent)" /></svg>;
    case 'jointBall':
      return <svg {...s}><circle cx="10" cy="8" r="4.500" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="M3.500 10a6.500 6.500 0 0 0 13 0v7h-13Z" fill="currentColor" fillOpacity="0.18" /></svg>;
    case 'rigidGroup':
      return <svg {...s}><path d="M2.500 2.500h15v15h-15Z" strokeDasharray="2.500 2" /><path d="M5.500 6h4v4h-4ZM10.500 10h4v4h-4Z" stroke="var(--ss-accent)" fill="var(--ss-accent)" fillOpacity="0.25" /></svg>;
    case 'ground':
      return <svg {...s}><path d="M10 3v7M4 10h12M6.500 13h7M8.700 16h2.600" stroke="var(--ss-accent)" strokeWidth={1.8} /></svg>;
    case 'relationGear':
      return <svg {...s}><circle cx="7" cy="8" r="3.600" /><circle cx="7" cy="8" r="5" strokeDasharray="1.800 1.340" strokeWidth={1.8} /><circle cx="14.200" cy="14.200" r="2.300" stroke="var(--ss-accent)" /><circle cx="14.200" cy="14.200" r="3.600" stroke="var(--ss-accent)" strokeDasharray="1.500 1.330" strokeWidth={1.6} /></svg>;
    case 'relationRack':
      return <svg {...s}><circle cx="10" cy="7" r="3" stroke="var(--ss-accent)" /><circle cx="10" cy="7" r="4.400" stroke="var(--ss-accent)" strokeDasharray="1.700 1.260" strokeWidth={1.7} /><path d="M2.500 17v-3h2v-1.500h2V14h2v-1.500h2V14h2v-1.500h2V14h3v3Z" /></svg>;
    case 'relationScrew':
      return <svg {...s}><path d="M6 3h8v3H6Z" fill="currentColor" fillOpacity="0.18" /><path d="M8 6v9.500l2 2 2-2V6" /><path d="m7 9.500 6-1.500M7 12l6-1.500M7 14.500 13 13" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'relationLink':
      return <svg {...s}><path d="M8.500 11.500a3 3 0 0 1 0-4.200l2.300-2.300a3 3 0 0 1 4.200 4.200L13.700 10.500" /><path d="M11.500 8.500a3 3 0 0 1 0 4.200L9.200 15A3 3 0 0 1 5 10.800L6.300 9.500" stroke="var(--ss-accent)" /></svg>;
    case 'bom':
      return <svg {...s}><rect x="3" y="3.500" width="14" height="13" rx="1" /><path d="M3 7h14M7 7v9.500M3 10.200h14M3 13.400h14" /><path d="M9 5.300h5" stroke="var(--ss-accent)" /></svg>;
    case 'interference':
      return <svg {...s}><path d="M3 3.500h9v9H3Z" /><path d="M8 7.500h9v9H8Z" /><path d="M8 7.500h4v5H8Z" stroke="var(--ss-accent)" fill="var(--ss-accent)" fillOpacity="0.5" /></svg>;
    case 'deletePart':
      return <svg {...s}><path d="M4 6h12M7 6V4h6v2M6 6l1 11h6l1-11" /></svg>;
    case 'modifyFillet':
      return <svg {...s}><path d="M4 15V9a5 5 0 0 1 5-5h6" /><path d="m11 10 4 4m0-4-4 4" stroke="var(--ss-accent)" /></svg>;
    case 'frame':
      return <svg {...s}><path d="M3 16V4h12v12M7 16V8h8" /></svg>;
    case 'sheetMetal':
      return <svg {...s}><path d="M3 14h6l4-8h4" /><path d="M3 16h7l4-8h3" stroke="var(--ss-accent)" /></svg>;
    case 'flip':
      return <svg {...s}><path d="M4 7h12m0 0-3-3m3 3-3 3M16 13H4m0 0 3-3m-3 3 3 3" /></svg>;
    case 'measure':
      return <svg {...s}><path d="M3 13 13 3l4 4L7 17l-4-4Z" /><path d="m8 8 2 2m1-5 2 2m-8 4 2 2" /></svg>;
    case 'sketchInspect':
      return <svg {...s}><circle cx="8.6" cy="8.6" r="5.8" /><path d="m13 13 4.4 4.4" /><path d="m6.4 10.8.5-2 3.4-3.4 1.5 1.5-3.4 3.4-2 .5Z" stroke="var(--ss-accent)" /></svg>;
    case 'modeIn':
      return <svg {...s}><rect x="3" y="7" width="10" height="10" fill="currentColor" stroke="none" opacity=".55" /><path d="M17 3 9 11M9 6v5h5" /></svg>;
    case 'modeOut':
      return <svg {...s}><rect x="3" y="7" width="10" height="10" fill="currentColor" stroke="none" opacity=".55" /><path d="m9 11 8-8M12 3h5v5" /></svg>;
    case 'diagnostics':
      return <svg {...s}><path d="M3 14a7 7 0 0 1 14 0" /><path d="m10 14 4-6" stroke="var(--ss-accent)" /><circle cx="10" cy="14" r="1.2" fill="currentColor" /></svg>;
    case 'mass':
      return <svg {...s}><path d="M10 3v14M4 7h12M6 17h8" /><path d="M4 7 2.5 12h3L4 7ZM16 7l-1.5 5h3L16 7Z" /></svg>;
    case 'assembly':
      return <svg {...s}><path d="M10 2.5 13.5 4.5v4L10 10.5 6.5 8.5v-4ZM6.5 4.5 10 6.5l3.5-2M10 6.5v4" /><path d="M3 12.5h5V17H3ZM12 12.5h5V17h-5Z" /></svg>;
    case 'viewInsert':
      return <svg {...s}><path d="M3 3.500h14v13H3Z" strokeOpacity="0.6" /><path d="M6 7h4.500v6H6Z" stroke="var(--ss-accent)" /><path d="M14 8v4M12 10h4" /></svg>;
    case 'viewProjected':
      return <svg {...s}><path d="M3 11h6v6H3Z" /><path d="M3 3h6v5H3ZM12 11h5v6h-5Z" stroke="var(--ss-accent)" strokeDasharray="2.200 1.800" /></svg>;
    case 'viewAuxiliary':
      return <svg {...s}><path d="M3 17V8l6 5v4Z" /><path d="m7 6.500 4-4.500 6 5-4 4.500Z" stroke="var(--ss-accent)" /></svg>;
    case 'viewDetail':
      return <svg {...s}><circle cx="6" cy="13.500" r="3" /><circle cx="13" cy="7" r="4.500" stroke="var(--ss-accent)" /><path d="M8.200 11.500 9.500 10M11 7.500h4M13 5.500v3.500" /></svg>;
    case 'note':
      return <svg {...s}><path d="M2.500 16.500 7 11h3" stroke="var(--ss-accent)" /><path d="m2.500 16.500.7-2.700M2.500 16.500l2.700-.8" stroke="var(--ss-accent)" /><path d="m10.500 13 3.250-9L17 13M11.700 10h4.200" /></svg>;
    case 'modelDimension':
      return <svg {...s}><path d="M4 12.500V17M16 12.500V17M4 15h12" stroke="var(--ss-accent)" /><path d="m6.200 13.400-2.200 1.600 2.200 1.600M13.800 13.400l2.200 1.600-2.200 1.600" stroke="var(--ss-accent)" /><path d="m10 2.500 4.500 2.300v4L10 11 5.500 8.800v-4ZM5.500 4.800 10 7l4.500-2.200M10 7v4" /></svg>;
    case 'tolerance':
      return <svg {...s}><path d="M3 5v11M9 5v11M3 13.500h6" /><path d="M12 7h5M14.500 4.500v5M12 13.500h5" stroke="var(--ss-accent)" /></svg>;
    case 'gdtFrame':
      return <svg {...s}><path d="M2 6h16v8H2ZM8.500 6v8M14 6v8" /><circle cx="5.250" cy="10" r="1.700" stroke="var(--ss-accent)" /><path d="M5.250 7v6M2.900 10h4.700" stroke="var(--ss-accent)" /></svg>;
    case 'datum':
      return <svg {...s}><path d="M6 2.500h8v8H6Z" /><path d="m8 9 2-5 2 5M8.700 7.300h2.600" stroke="var(--ss-accent)" /><path d="M10 10.500v2.500" /><path d="M6.800 17h6.400L10 13Z" fill="currentColor" /></svg>;
    case 'surfaceFinish':
      return <svg {...s}><path d="M2.500 10h7L6 16.500 2.500 10M6 16.500 13 4h5" stroke="var(--ss-accent)" /><path d="M2 17.500h9" /></svg>;
    case 'centerMark':
      return <svg {...s}><circle cx="10" cy="10" r="5" strokeOpacity="0.7" /><path d="M10 2v5M10 9v2M10 13v5M2 10h5M9 10h2M13 10h5" stroke="var(--ss-accent)" strokeWidth={1.300} /></svg>;
    case 'centerLine':
      return <svg {...s}><path d="M4 3.500v13M16 3.500v13" /><path d="M10 2v5M10 9v2M10 13v5" stroke="var(--ss-accent)" /></svg>;
    case 'balloon':
      return <svg {...s}><circle cx="12.500" cy="7" r="4.500" stroke="var(--ss-accent)" /><path d="M9.300 10.200 3 16.500M3 16.500l.5-2.800M3 16.500l2.800-.5M12 5.500l1-.7v4.400" /></svg>;
    case 'sheetAdd':
      return <svg {...s}><path d="M11 16.500H3v-13h14V9" /><path d="M15 12v6M12 15h6" stroke="var(--ss-accent)" /></svg>;
    case 'drawing':
      return <svg {...s}><path d="M3 3.5h14v13H3Z" /><path d="M5.5 6h5v4h-5ZM13 6h1.5M13 8h1.5M10.5 13.5H17M10.5 13.5v3" /></svg>;
    case 'cube':
      return <svg {...s}><path d="M10 3 17 7v6l-7 4-7-4V7l7-4Z" /><path d="M3 7l7 4 7-4M10 11v6" /></svg>;
    case 'appearance':
      return <svg {...s}><circle cx="10" cy="10" r="6.5" /><circle cx="7.5" cy="8" r="1" fill="currentColor" /><circle cx="11.5" cy="7.5" r="1" fill="currentColor" /><circle cx="13" cy="11" r="1" fill="currentColor" /></svg>;
    case 'addAppearance':
      return <svg {...s}><circle cx="8.5" cy="9" r="5.8" /><circle cx="6.3" cy="7.2" r=".9" fill="currentColor" /><circle cx="9.8" cy="6.6" r=".9" fill="currentColor" /><path d="M15.5 12v6M12.500 15h6" stroke="var(--ss-accent)" strokeWidth="1.8" /></svg>;
    case 'variable':
      return <svg {...s}><path d="M5 3.5Q1.8 10 5 16.5M15 3.5Q18.2 10 15 16.5M7.3 7.2c1.6 0 1.9 1 2.7 2.9s1.2 2.9 2.7 2.9M12.7 7.2c-2 0-3.2 5.8-5.4 5.8" /></svg>;
    case 'config':
      return <svg {...s}><rect x="3" y="4" width="14" height="12" rx="1" /><path d="M3 8.5h14M8 8.5V16" /></svg>;
    case 'configured':
      return <svg {...s} strokeWidth=".7"><path d="M3 4.500h14v11H3ZM3 7.500h14M3 11.500h14M7.500 4.500v11M12.300 4.500v11" /><path d="M3 4.500h14v3H3Z" fill="currentColor" opacity=".25" /></svg>;
    case 'history':
      return <svg {...s}><circle cx="10" cy="10" r="6.5" /><path d="M10 6.5V10l2.5 2" /></svg>;
    case 'notes':
      return <svg {...s}><rect x="4" y="3" width="12" height="14" rx="1" /><path d="M7 7h6M7 10h6M7 13h4" /></svg>;
    case 'timer':
      return <svg {...s}><circle cx="10" cy="11" r="6" /><path d="M8 2.5h4M10 5V2.5M10 11l3-2.5" /></svg>;
    case 'save':
      return <svg {...s}><path d="M4 3h9l3 3v11H4V3Z" /><path d="M7 3v4h5V3M7 17v-5h6v5" /></svg>;
    case 'export':
      return <svg {...s}><path d="M10 3v9m0-9-3 3m3-3 3 3M4 13v4h12v-4" /></svg>;
    case 'settings':
      return <svg {...s}><circle cx="10" cy="10" r="2.5" /><path d="M8.5 4.6L8.7 2.5L11.3 2.5L11.5 4.6L12.8 5.1L14.4 3.8L16.2 5.6L14.9 7.2L15.4 8.5L17.5 8.7L17.5 11.3L15.4 11.5L14.9 12.8L16.2 14.4L14.4 16.2L12.8 14.9L11.5 15.4L11.3 17.5L8.7 17.5L8.5 15.4L7.2 14.9L5.6 16.2L3.8 14.4L5.1 12.8L4.6 11.5L2.5 11.3L2.5 8.7L4.6 8.5L5.1 7.2L3.8 5.6L5.6 3.8L7.2 5.1Z" /></svg>;
    case 'panelList':
      return <svg {...s}><path d="M4 5h12M4 10h12M4 15h8" /></svg>;
    case 'section':
      return <svg {...s}><path d="M3 10h14" stroke="var(--ss-accent)" strokeDasharray="2.5 2" /><rect x="5" y="4" width="10" height="12" rx="1" /></svg>;
    case 'line':
      return <svg {...s}><circle cx="5" cy="15" r="1.4" fill="currentColor" /><circle cx="15" cy="5" r="1.4" fill="currentColor" /><path d="M6 14 14 6" /></svg>;
    case 'rect':
      return <svg {...s}><rect x="3.5" y="5" width="13" height="10" /></svg>;
    case 'rectCenter':
      return <svg {...s}><rect x="3.5" y="5" width="13" height="10" /><circle cx="10" cy="10" r="1.4" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'circle':
      return <svg {...s}><circle cx="10" cy="10" r="6" /><circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none" /></svg>;
    case 'arc':
      return <svg {...s}><path d="M4 15A9 9 0 0 1 15 4" /><circle cx="4" cy="15" r="1.2" fill="currentColor" /><circle cx="15" cy="4" r="1.2" fill="currentColor" /></svg>;
    case 'polygon':
      return <svg {...s}><path d="M10 3 16.5 7v6L10 17l-6.5-4V7L10 3Z" /></svg>;
    case 'spline':
      return <svg {...s}><path d="M3 14c3-9 11 1 14-8" /></svg>;
    case 'bezier':
      return <svg {...s}><path d="M3.5 15C6 4 14 16 16.5 5" /><path d="M3.5 15 7 4.5l6 11L16.5 5" stroke="var(--ss-accent)" strokeWidth="1" strokeDasharray="2 1.6" /></svg>;
    case 'point':
      return <svg {...s}><circle cx="10" cy="10" r="2.2" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'construction':
      return <svg {...s}><path d="M3 10h14" strokeDasharray="2.5 2.5" /></svg>;
    case 'trim':
      return <svg {...s}><path d="M4 16 14 4M4 10h12" /><path d="m11 7 4 4" stroke="var(--ss-accent)" /></svg>;
    case 'lineMid':
      return <svg {...s}><path d="M4 16 16 4" /><circle cx="10" cy="10" r="1.8" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'rectAligned':
      return <svg {...s}><path d="M7.5 3.5 17 9l-4.5 7.5L3 11Z" /></svg>;
    case 'circle3':
      return <svg {...s}><circle cx="10" cy="10" r="6.2" /><g fill="var(--ss-accent)" stroke="none"><circle cx="5.6" cy="5.6" r="1.7" /><circle cx="14.4" cy="5.6" r="1.7" /><circle cx="10" cy="16.2" r="1.7" /></g></svg>;
    case 'ellipse':
      return <svg {...s}><ellipse cx="10" cy="10" rx="7.5" ry="4.5" transform="rotate(-30 10 10)" /><circle cx="10" cy="10" r="1.2" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'arcTangent':
      return <svg {...s}><path d="M3 5h6" /><path d="M9 5a5.5 5.5 0 0 1 0 11" stroke="var(--ss-accent)" /><circle cx="9" cy="5" r="1.3" fill="currentColor" stroke="none" /></svg>;
    case 'arcCenter':
      return <svg {...s}><path d="M4 9A8 8 0 0 1 16 9" /><circle cx="10" cy="14.5" r="1.7" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'arcElliptical':
      return <svg {...s}><path d="M3 12.5C3.5 6.5 9 4 17 8" /><path d="M17 8c.6 4.500-6 8.500-11 7.500-1.800-.4-3-1.400-3-3" stroke="var(--ss-accent)" strokeWidth="1" strokeDasharray="2 1.6" /><circle cx="3" cy="12.5" r="1.3" fill="currentColor" stroke="none" /><circle cx="17" cy="8" r="1.3" fill="currentColor" stroke="none" /></svg>;
    case 'conic':
      return <svg {...s}><path d="M3 16C6 6 13 6 17 16" /><path d="M3 16 10 3.5 17 16" stroke="var(--ss-accent)" strokeWidth="1" strokeDasharray="2 1.6" /><circle cx="10" cy="3.5" r="1.3" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'splinePoint':
      return <svg {...s}><path d="M3 14c3-9 11 1 14-8" /><path d="M10 13.500v5M7.500 16h5" stroke="var(--ss-accent)" /><circle cx="10" cy="9.700" r="1.700" fill="var(--ss-accent)" stroke="none" /></svg>;
    case 'image':
      return <svg {...s}><rect x="2.5" y="4" width="15" height="12" rx="1" /><circle cx="7" cy="8" r="1.4" fill="var(--ss-accent)" stroke="none" /><path d="m3 15 4.500-4 3 2.500L14 9.500l3.500 4" /></svg>;
    case 'polygonOuter':
      return <svg {...s}><path d="M10 3.5 15.6 6.8v6.4L10 16.5l-5.6-3.3V6.8Z" /><circle cx="10" cy="10" r="7.6" stroke="var(--ss-accent)" strokeDasharray="3 2" /></svg>;
    case 'slot':
      return <svg {...s}><rect x="2.5" y="6" width="15" height="8" rx="4" /><path d="M6.5 10h7" stroke="var(--ss-accent)" strokeDasharray="2 1.5" /></svg>;
    case 'extend':
      return <svg {...s}><path d="M3 10h6M16.5 3.5v13" /><path d="M9 10h7m-3-2.6 3 2.6-3 2.6" stroke="var(--ss-accent)" /></svg>;
    case 'sketchSplit':
      return <svg {...s}><path d="M3 13.5 8.6 11M11.4 9.5 17 7" /><path d="M8 5.5 12 15" stroke="var(--ss-accent)" /></svg>;
    case 'sketchChamfer':
      return <svg {...s}><path d="M4 16v-6l6-6h6" stroke="var(--ss-accent)" /><path d="M4 10V4h6" strokeDasharray="2 2" strokeOpacity="0.7" /></svg>;
    case 'offset':
      return <svg {...s}><path d="M4 14h12M4 9h12" /><path d="M10 14V9m0 0-2 2m2-2 2 2" stroke="var(--ss-accent)" /></svg>;
    case 'dimension':
      return <svg {...s}><path d="M4 4v12M16 4v12M4 10h12m-12 0 2.5-2m-2.5 2 2.5 2m9.5-2-2.5-2m2.5 2-2.5 2" stroke="var(--ss-accent)" /></svg>;
    case 'constraint':
      return <svg {...s}><circle cx="10" cy="10" r="5.5" /><path d="M6.5 10h7M10 6.5v7" /></svg>;
    case 'autoConstrain':
      return <svg {...s}><path d="M4 4.500v11.500h11.500M7 13h2.500v-2.500" /><path d="M13 3c.4 2.900 1.600 4.100 4.500 4.500-2.900.4-4.100 1.600-4.500 4.500-.4-2.900-1.600-4.100-4.500-4.500 2.900-.4 4.100-1.600 4.500-4.500Z" stroke="var(--ss-accent)" /></svg>;
    case 'rotateCcw':
      return <svg {...s}><path d="M5 10a5.5 5.5 0 1 1 2 4.3" /><path d="M4 6.5V10h3.5" /></svg>;
    case 'rotateCw':
      return <svg {...s}><path d="M15 10a5.5 5.5 0 1 0-2 4.3" /><path d="M16 6.5V10h-3.5" /></svg>;
    case 'arrowUp':
      return <svg {...s}><path d="m6 12 4-4 4 4" /></svg>;
    case 'arrowDown':
      return <svg {...s}><path d="m6 8 4 4 4-4" /></svg>;
    case 'arrowLeft':
      return <svg {...s}><path d="m12 6-4 4 4 4" /></svg>;
    case 'trash':
      return <svg {...s}><path d="M4 6h12M7 6V4h6v2M6 6l1 11h6l1-11" /></svg>;
    case 'recent':
      return <svg {...s}><circle cx="10" cy="10" r="6.8" /><path d="M10 6v4.300l2.800 1.700" /></svg>;
    case 'gauge':
      return <svg {...s}><path d="M3.500 14.500a7 7 0 1 1 13 0M10 12l3.200-4" /><circle cx="10" cy="12.500" r="1.200" /></svg>;
    case 'backup':
      return <svg {...s}><path d="M3.500 6.500c0-1.400 2.900-2.500 6.500-2.500s6.500 1.100 6.500 2.500S13.600 9 10 9 3.500 7.900 3.500 6.500ZM3.500 6.500v7c0 1.400 2.900 2.500 6.500 2.500s6.500-1.100 6.500-2.500v-7M3.500 10c0 1.400 2.900 2.500 6.500 2.500s6.500-1.100 6.500-2.500" /></svg>;
    case 'person':
      return <svg {...s}><circle cx="10" cy="7" r="3.100" /><path d="M4 16.500c0-3.300 2.700-5 6-5s6 1.700 6 5" /></svg>;
    case 'people':
      return <svg {...s}><circle cx="7.500" cy="7" r="2.700" /><path d="M2.500 16c0-3 2.200-4.500 5-4.500s5 1.500 5 4.500M12.800 4.600a2.500 2.500 0 0 1 0 4.800M14.500 11.900c1.900.5 3 1.900 3 4.100" /></svg>;
    case 'star':
    case 'starOn':
      return <svg {...s}><path d="m10 3 2.100 4.500 4.900.6-3.600 3.400.9 4.900L10 14l-4.300 2.400.9-4.900L3 8.100l4.900-.6Z" fill={name === 'starOn' ? 'currentColor' : 'none'} /></svg>;
    case 'more':
      return <svg {...s} fill="currentColor" stroke="none"><circle cx="4.500" cy="10" r="1.500" /><circle cx="10" cy="10" r="1.500" /><circle cx="15.500" cy="10" r="1.500" /></svg>;
    case 'grid':
      return <svg {...s}><path d="M3.500 3.500h5v5h-5ZM11.500 3.500h5v5h-5ZM3.500 11.500h5v5h-5ZM11.500 11.500h5v5h-5Z" /></svg>;
    case 'pause':
      return <svg {...s}><path d="M7.5 5v10M12.5 5v10" /></svg>;
    case 'pin':
      return <svg {...s}><path d="M10 17v-5M6 12h8l-1-3V4H7v5l-1 3Z" /></svg>;
    case 'flipArrow':
      return <svg {...s}><path d="M4.6 9.4 10.6 3.4M7.4 3.2h3.4v3.4" opacity={0.45} strokeWidth={1.3} /><path d="M17.5 2.5 7.5 12.5" strokeWidth={2.2} /><path d="M2.6 17.4 4.6 8.8 11.2 15.4Z" fill="currentColor" stroke="none" /></svg>;
    case 'reorder':
      return <svg {...s}><path d="M6 16V3.4M2.8 6.8 6 3.4l3.2 3.4M14 4v12.6M10.8 13.2 14 16.6l3.2-3.4" strokeWidth={1.4} /></svg>;
    case 'flipTurn':
      return <svg {...s}><path d="M13.6 15.2A6.4 6.4 0 1 1 12.8 4.2" strokeWidth={2.2} /><path d="M11.6 1.2 17.4 5l-5.4 3.4Z" fill="currentColor" stroke="none" /><path d="M16.6 7.6a6.4 6.4 0 0 1-.6 5" opacity={0.45} /></svg>;
    case 'clock':
      return <svg {...s}><circle cx="10" cy="10" r="6.5" /><path d="M10 10V3.5A6.5 6.5 0 0 1 16.5 10Z" fill="currentColor" stroke="none" /></svg>;
    case 'errorDot':
      return <svg {...s}><circle cx="10" cy="10" r="8" fill="#d9484f" stroke="none" /><path d="M10 5.5v5M10 13.8v.4" stroke="#fff" strokeWidth={2.2} /></svg>;
    case 'planeSolid':
      return <svg {...s}><path d="M3 4.5h6.5v6H17v6H3Z" fill="currentColor" stroke="none" fillOpacity="0.85" /></svg>;
    case 'folderAdd':
      return <svg {...s}><path d="M2.5 5.5h5l1.5 2h8.5v8h-15v-10Z" /><path d="M10 9.4v4.2M7.9 11.5h4.2" stroke="var(--ss-accent)" /></svg>;
    case 'listToggle':
      return <svg {...s}><path d="m3 4.5 1.6 1.6L6.2 4.5M9 5.3h8M10.5 10H17M10.5 14.7H17M4.6 7.5v7.2h3.2M4.6 10h3.2" /></svg>;
    case 'text':
      return <svg {...s}><path d="M5 16 10 4l5 12M6.8 12h6.4" /></svg>;
    case 'intersect':
      return <svg {...s}><path d="M6.5 3.5 13 6v11l-6.5-2.5Z" fill="currentColor" fillOpacity="0.2" /><path d="M2.5 11.5 7 9m6 2.5 4.5-2.5" strokeOpacity="0.6" /><path d="M6.5 9 13 11.5" stroke="var(--ss-accent)" strokeWidth={1.9} /></svg>;
    case 'project':
      return <svg {...s}><path d="M4 6.5 10 3l6 3.5v7L10 17l-6-3.5Z" fill="currentColor" fillOpacity="0.2" /><path d="M10 10v7M4 6.5l6 3.5 6-3.5" stroke="var(--ss-accent)" /></svg>;
    case 'sketchFillet':
      return <svg {...s}><path d="M4 16V10a6 6 0 0 1 6-6h6" stroke="var(--ss-accent)" /><path d="M4 10V4h6" strokeDasharray="2 2" strokeOpacity="0.7" /></svg>;
    case 'dxf':
      return <svg {...s}><path d="M5 3h7l3.5 3.5V17H5Z" /><path d="M7.5 12.5 10 9l2.5 3.5" stroke="var(--ss-accent)" /></svg>;
    case 'enclose':
      return <svg {...s}><path d="M4 6.5 10 3l6 3.5v7L10 17l-6-3.5Z" fill="currentColor" fillOpacity="0.18" /><path d="M4 6.5l6 3.5 6-3.5M10 10v7" stroke="var(--ss-accent)" /></svg>;
    case 'faceBlend':
      return <svg {...s}><path d="M3 4v7a6 6 0 0 0 6 6h8" stroke="var(--ss-accent)" strokeWidth={1.8} /><path d="M3 4h5v4a4 4 0 0 0 4 4h5v5" strokeOpacity="0.5" /></svg>;
    case 'bodyDraft':
      return <svg {...s}><path d="M6 3h8l2 7-2 7H6l-2-7Z" fill="currentColor" fillOpacity="0.18" /><path d="M2.5 10h15" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'patternCurve':
      return <svg {...s}><path d="M3 15C6 5 13 16 17 5" stroke="var(--ss-accent)" /><rect x="2" y="12.5" width="4" height="4" /><rect x="8" y="8.5" width="4" height="4" /><rect x="14" y="3" width="4" height="4" /></svg>;
    case 'wrap':
      return <svg {...s}><path d="M5 4v12c0 1.2 2.2 2 5 2s5-.8 5-2V4" /><ellipse cx="10" cy="4" rx="5" ry="1.8" /><path d="M5 8.5c0 1 2 1.8 5 1.8v4.2c-3 0-5-.8-5-1.8Z" stroke="var(--ss-accent)" fill="var(--ss-accent)" fillOpacity="0.3" /></svg>;
    case 'decal':
      return <svg {...s}><rect x="3" y="4" width="14" height="12" rx="1" /><path d="m5 14 3.5-4.5 2.5 3 2-2 2.5 3.5" stroke="var(--ss-accent)" /><circle cx="13" cy="7.5" r="1.2" stroke="var(--ss-accent)" /></svg>;
    case 'replaceFace':
      return <svg {...s}><path d="M4 9v7h12V9" /><path d="M4 9c4-3 8 2 12-1" stroke="var(--ss-accent)" strokeWidth={1.8} /><path d="M4 5h12" strokeDasharray="2 2" strokeOpacity="0.7" /></svg>;
    case 'offsetSurface':
      return <svg {...s}><path d="M3 14c4-4 10 2 14-3" /><path d="M3 9c4-4 10 2 14-3" stroke="var(--ss-accent)" /><path d="M10 10.500V7.5" /></svg>;
    case 'boundarySurface':
      return <svg {...s}><path d="M4 5c4-2 8 2 12 0v10c-4 2-8-2-12 0Z" fill="currentColor" fillOpacity="0.18" /><path d="M4 5c4-2 8 2 12 0M4 15c4-2 8 2 12 0" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'fill':
      return <svg {...s}><path d="M4 12 8 5l8 2-2 8Z" fill="var(--ss-accent)" fillOpacity="0.3" stroke="none" /><path d="M4 12 8 5l8 2-2 8Z" stroke="var(--ss-accent)" /></svg>;
    case 'extendSurface':
      return <svg {...s}><path d="M3 6h7v9H3Z" fill="currentColor" fillOpacity="0.18" /><path d="M10 6h6v9h-6" strokeDasharray="2 2" /><path d="M11 10.500h5m-2-2 2 2-2 2" stroke="var(--ss-accent)" /></svg>;
    case 'ruledSurface':
      return <svg {...s}><path d="M3 15c4-3 9 1 14-2" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="M3 7c4-3 9 1 14-2M3 7v8M7.5 5.800v8M12 6v7.500M17 5v8" strokeOpacity="0.7" /></svg>;
    case 'mutualTrim':
      return <svg {...s}><path d="M3 13h7V6" strokeWidth={1.7} stroke="var(--ss-accent)" /><path d="M10 13h7M10 6V3M10 13v4" strokeDasharray="1.8 1.8" strokeOpacity="0.7" /></svg>;
    case 'helix':
      return <svg {...s}><path d="M5 4c0 2 10 1 10 3.200S5 8 5 10.200s10 1 10 3.2-7 2-7 3.6" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'fitSpline':
      return <svg {...s}><path d="M3 15C5 4 10 6 11 10s5 4 6-6" stroke="var(--ss-accent)" /><circle cx="3" cy="15" r="1.3" /><circle cx="11" cy="10" r="1.3" /><circle cx="17" cy="4" r="1.3" /></svg>;
    case 'projectedCurve':
      return <svg {...s}><path d="M3 13c4-3 9 3 14 0v4c-5 2-9-2-14 0Z" fill="currentColor" fillOpacity="0.18" /><path d="M4 5c4-3 8 3 12 0" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="M10 7v5m-2-2 2 2 2-2" /></svg>;
    case 'bridgingCurve':
      return <svg {...s}><path d="M3 4v5M17 11v5" strokeWidth={1.7} /><path d="M3 9c0 5 14-3 14 2" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'compositeCurve':
      return <svg {...s}><path d="M3 15V8" /><path d="M3 8c0-5 7-5 7 0" stroke="var(--ss-accent)" /><path d="M10 8v5h7" /><circle cx="3" cy="8" r="1" /><circle cx="10" cy="8" r="1" /></svg>;
    case 'intersectionCurve':
      return <svg {...s}><path d="M3 6h9v11H3Z" fill="currentColor" fillOpacity="0.18" /><path d="M8 3h9v10H8Z" fill="currentColor" fillOpacity="0.18" /><path d="M8 6c1 3 3 4 4 7" stroke="var(--ss-accent)" strokeWidth={1.9} /></svg>;
    case 'trimCurve':
      return <svg {...s}><path d="M3 14c3-6 6-6 8-4" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="M11 10c2 1.5 4 1 6-3" strokeDasharray="2 2" /><path d="M11 6v8" /></svg>;
    case 'isocline':
      return <svg {...s}><path d="M4 15a6 6 0 0 1 12 0" fill="currentColor" fillOpacity="0.18" /><path d="M6 11.500c2 1.5 6 1.5 8 0" stroke="var(--ss-accent)" strokeWidth={1.7} /><path d="M10 7V3" /></svg>;
    case 'offsetCurve':
      return <svg {...s}><path d="M3 6c4-3 10 3 14 0v9c-4 3-10-3-14 0Z" fill="currentColor" fillOpacity="0.18" /><path d="M4 9.500c4-2 8 2 12 0" strokeOpacity="0.8" /><path d="M4 12.500c4-2 8 2 12 0" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'isoparametricCurve':
      return <svg {...s}><path d="M3 6c4-3 10 3 14 0v9c-4 3-10-3-14 0Z" fill="currentColor" fillOpacity="0.18" /><path d="M10 6v9" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'routingCurve':
      return <svg {...s}><path d="M3 16h5V8h6V3" stroke="var(--ss-accent)" strokeWidth={1.7} /><circle cx="3" cy="16" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="14" cy="3" r="1.2" /></svg>;
    case 'mateConnector':
      return <svg {...s}><circle cx="9" cy="12" r="5" fill="currentColor" fillOpacity="0.18" /><path d="M9 12V3M9 12h8M9 12l-5 4" stroke="var(--ss-accent)" /></svg>;
    case 'frameTrim':
      return <svg {...s}><path d="M3 5h9v4H3Z" fill="currentColor" fillOpacity="0.18" /><path d="M12 3h4v14h-4Z" fill="currentColor" fillOpacity="0.18" /><path d="M12 2.500v15" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'gusset':
      return <svg {...s}><path d="M4 3v13h13" strokeWidth={1.7} /><path d="M4 7v9h9Z" stroke="var(--ss-accent)" fill="var(--ss-accent)" fillOpacity="0.3" /></svg>;
    case 'endCap':
      return <svg {...s}><path d="M4 6h9v8H4Z" fill="currentColor" fillOpacity="0.18" /><path d="M14.5 4.500v11" stroke="var(--ss-accent)" strokeWidth={2.4} /></svg>;
    case 'flange':
      return <svg {...s}><path d="M3 15h10a3 3 0 0 0 3-3V4" stroke="var(--ss-accent)" strokeWidth={1.8} /><path d="M3 12h10" strokeOpacity="0.5" /></svg>;
    case 'hem':
      return <svg {...s}><path d="M3 13h11a2.5 2.5 0 0 0 0-5H8" stroke="var(--ss-accent)" strokeWidth={1.8} /></svg>;
    case 'tab':
      return <svg {...s}><path d="M3 11h14v5H3Z" fill="currentColor" fillOpacity="0.18" /><path d="M7 11V5h6v6" stroke="var(--ss-accent)" strokeWidth={1.7} /></svg>;
    case 'bend':
      return <svg {...s}><path d="M3 14h7l6-8" stroke="var(--ss-accent)" strokeWidth={1.8} /><path d="M10 14h7" strokeDasharray="2 2" /></svg>;
    case 'makeJoint':
      return <svg {...s}><path d="M3 16V7l5-3v9Z" fill="currentColor" fillOpacity="0.18" /><path d="M9.500 4 17 7v9l-7.500-3Z" stroke="var(--ss-accent)" /><path d="M3 16l5-3m1.500 0 7.500 3" /></svg>;
    case 'cornerBreak':
      return <svg {...s}><path d="M17 16H3v-5a7 7 0 0 1 7-7h7Z" fill="currentColor" fillOpacity="0.18" /><path d="M3 11a7 7 0 0 1 7-7" stroke="var(--ss-accent)" strokeWidth={1.8} /></svg>;
    case 'jog':
      return <svg {...s}><path d="M3 14h6V7h8" stroke="var(--ss-accent)" strokeWidth={1.8} /></svg>;
    default:
      return <svg {...s}><rect x="4" y="4" width="12" height="12" rx="2" /></svg>;
  }
};

/** The mark and the name. The name is set in Sora SemiBold (The Sora Project Authors, SIL Open Font License 1.1), as outlines so that no font is loaded. */
export const Logo: React.FC<{ size: number }> = ({ size }) => (
  <>
    <Icon name="brand" size={size} />
    <svg className="word" role="img" aria-label="SolidShape" height={size * 0.635} viewBox="0 0 5655 959" fill="currentColor">
      <path d="M300 778Q203 778 137 747Q70 716 35 662Q0 607 0 538H139Q139 567 155 595Q171 622 207 639Q242 656 300 656Q352 656 387 641Q422 626 439 602Q456 577 456 546Q456 507 423 484Q390 460 321 454L257 449Q152 440 90 384Q27 327 27 234Q27 164 60 114Q93 63 153 36Q212 8 292 8Q375 8 435 37Q495 66 528 119Q561 171 561 242H422Q422 212 408 187Q393 161 365 146Q336 130 292 130Q250 130 222 144Q194 158 180 182Q166 206 166 234Q166 268 191 294Q216 319 270 323L334 329Q412 335 471 362Q530 389 563 435Q595 481 595 546Q595 615 559 668Q523 720 457 749Q390 778 300 778ZM955 778Q883 778 828 755Q773 732 735 693Q697 653 678 603Q658 553 658 499V478Q658 422 679 372Q699 321 738 282Q776 242 831 220Q886 197 955 197Q1024 197 1079 220Q1134 242 1173 282Q1211 321 1231 372Q1251 422 1251 478V499Q1251 553 1232 603Q1212 653 1174 693Q1136 732 1081 755Q1026 778 955 778ZM955 659Q1006 659 1041 637Q1076 614 1094 576Q1112 537 1112 488Q1112 438 1094 400Q1075 361 1040 339Q1004 316 955 316Q906 316 871 339Q835 361 816 400Q797 438 797 488Q797 537 816 576Q834 614 869 637Q904 659 955 659ZM1499 759H1360V29H1499V759ZM1499 133H1292V29H1499V133ZM1803 759H1664V216H1803V759ZM1803 320H1588V216H1803V320ZM1715 151Q1674 151 1655 130Q1635 108 1635 75Q1635 42 1655 21Q1674 0 1715 0Q1756 0 1775 21Q1794 42 1794 75Q1794 108 1775 130Q1756 151 1715 151ZM2168 777Q2111 777 2063 756Q2015 735 1980 697Q1945 659 1926 609Q1907 558 1907 499V478Q1907 420 1926 369Q1944 318 1978 280Q2011 242 2059 221Q2106 199 2164 199Q2228 199 2277 227Q2325 254 2354 309Q2383 364 2386 447L2345 399V29H2484V759H2374V528H2398Q2395 611 2364 667Q2333 722 2283 750Q2232 777 2168 777ZM2199 660Q2240 660 2274 642Q2308 623 2329 588Q2349 552 2349 504V464Q2349 416 2328 384Q2307 351 2273 334Q2239 316 2199 316Q2154 316 2120 338Q2085 359 2066 398Q2046 437 2046 489Q2046 541 2066 580Q2086 618 2121 639Q2155 660 2199 660ZM2882 778Q2785 778 2719 747Q2652 716 2617 662Q2582 607 2582 538H2721Q2721 567 2737 595Q2753 622 2789 639Q2824 656 2882 656Q2934 656 2969 641Q3004 626 3021 602Q3038 577 3038 546Q3038 507 3005 484Q2972 460 2903 454L2839 449Q2734 440 2672 384Q2609 327 2609 234Q2609 164 2642 114Q2675 63 2735 36Q2794 8 2874 8Q2957 8 3017 37Q3077 66 3110 119Q3143 171 3143 242H3004Q3004 212 2990 187Q2975 161 2947 146Q2918 130 2874 130Q2832 130 2804 144Q2776 158 2762 182Q2748 206 2748 234Q2748 268 2773 294Q2798 319 2852 323L2916 329Q2994 335 3053 362Q3112 389 3145 435Q3177 481 3177 546Q3177 615 3141 668Q3105 720 3039 749Q2972 778 2882 778ZM3415 759H3276V29H3415V455H3391Q3391 373 3412 316Q3433 259 3475 229Q3516 199 3580 199H3586Q3679 199 3727 263Q3775 327 3775 449V759H3636V436Q3636 384 3607 354Q3577 324 3529 324Q3478 324 3447 358Q3415 391 3415 445V759ZM4343 759H4233V598H4210V419Q4210 372 4187 349Q4164 326 4116 326Q4091 326 4056 327Q4021 328 3986 330Q3950 331 3922 333V215Q3945 213 3974 211Q4003 209 4034 209Q4064 208 4091 208Q4175 208 4231 230Q4286 252 4315 299Q4343 346 4343 422V759ZM4058 773Q3999 773 3955 752Q3910 731 3886 692Q3861 653 3861 598Q3861 538 3891 500Q3920 462 3974 443Q4027 424 4099 424H4225V507H4097Q4049 507 4024 531Q3998 554 3998 591Q3998 628 4024 651Q4049 674 4097 674Q4126 674 4151 664Q4175 653 4192 628Q4208 602 4210 558L4244 597Q4239 654 4217 693Q4194 732 4155 753Q4115 773 4058 773ZM4611 959H4472V216H4582V450L4565 449Q4569 366 4600 310Q4630 254 4681 227Q4732 199 4795 199Q4853 199 4900 220Q4946 241 4980 279Q5013 317 5031 368Q5049 418 5049 476V497Q5049 556 5032 607Q5014 657 4981 696Q4947 734 4900 756Q4853 777 4795 777Q4734 777 4684 752Q4633 726 4602 673Q4571 619 4567 534L4611 601V959ZM4760 660Q4805 660 4839 638Q4872 616 4891 577Q4910 537 4910 487Q4910 435 4891 397Q4872 359 4839 338Q4805 316 4760 316Q4719 316 4685 334Q4650 352 4629 387Q4607 422 4607 471V511Q4607 558 4629 591Q4651 624 4686 642Q4721 660 4760 660ZM5394 778Q5324 778 5272 754Q5219 730 5185 690Q5150 649 5133 599Q5115 549 5115 497V478Q5115 424 5133 374Q5150 323 5185 284Q5219 244 5270 221Q5321 197 5388 197Q5476 197 5536 236Q5595 274 5625 337Q5655 399 5655 471V521H5174V436H5568L5525 478Q5525 426 5510 389Q5495 352 5465 332Q5434 312 5388 312Q5342 312 5310 333Q5278 354 5262 394Q5245 433 5245 488Q5245 539 5261 579Q5277 618 5310 641Q5343 663 5394 663Q5445 663 5477 643Q5509 622 5518 592H5646Q5634 648 5600 690Q5566 732 5514 755Q5461 778 5394 778Z" />
    </svg>
  </>
);
