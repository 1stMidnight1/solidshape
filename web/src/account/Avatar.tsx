import React from 'react';
import type { Person } from '../session';

const initials = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((w) => [...w][0])
    .filter((_, i, all) => i === 0 || i === all.length - 1)
    .join('')
    .toUpperCase();
const hue = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** The picture of a person, or their initials on a color of their own. */
export const Avatar: React.FC<{ of: Person; size?: number }> = ({ of, size = 26 }) => (
  <span className="ss-avatar" style={{ width: size, height: size, fontSize: size * 0.42, background: `hsl(${hue(of.id)} 38% 40%)` }}>
    {of.picture ? <img alt="" src={`/api/account/picture/${of.id}?v=${of.picture}`} /> : initials(of.display)}
  </span>
);
