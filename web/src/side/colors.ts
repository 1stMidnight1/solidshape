/** Colors as the appearance editor works with them: #rrggbb, and hue, saturation and brightness from 0 to 1. */
export type Rgb = [number, number, number];
export type Hsv = [number, number, number];

export const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
export const hexOf = (c: Rgb) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
export function hsvOf(hex: string): Hsv {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, max ? d / max : 0, max];
}
export function ofHsv([h, s, v]: Hsv): string {
  const at = (n: number) => {
    const k = (n + h * 6) % 6;
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return hexOf([at(5), at(3), at(1)]);
}
/** A color with its opacity as two more digits, unless it is solid, and the two apart again. */
export const withClear = (hex: string, opacity: number) => (opacity < 1 ? hex + Math.round(opacity * 255).toString(16).padStart(2, '0') : hex);
export const clearOf = (kept: string): [hex: string, opacity: number] => [kept.slice(0, 7), kept.length > 7 ? Math.round(parseInt(kept.slice(7), 16) / 2.55) / 100 : 1];
const mix = (a: string, b: string, k: number) => hexOf(rgbOf(a).map((v, i) => v + (rgbOf(b)[i] - v) * k) as Rgb);

/** The colors of the first row, and below them each hue from light to dark. */
export const BASIC = ['#000000', '#1447e6', '#e02020', '#8cb8d4', '#7fa898', '#c4a47a', '#b97f7f', '#9a8fc0', '#a8a8a8', '#d4c46a', '#6fb07a'];
const HUES = ['#8f8f8f', '#948d80', '#7f8b97', '#c8452b', '#e0812c', '#e8bb25', '#4f9a3d', '#22a08f', '#3d85c8', '#5b55b8', '#97479f'];
const SHADES: Array<[string, number]> = [['#ffffff', 0.72], ['#ffffff', 0.46], ['#ffffff', 0.2], ['#000000', 0], ['#000000', 0.28], ['#000000', 0.55]];
export const PALETTE = SHADES.map(([to, k]) => HUES.map((hex) => mix(hex, to, k)));
