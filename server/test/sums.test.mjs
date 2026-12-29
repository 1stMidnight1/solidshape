import test from 'node:test';
import assert from 'node:assert/strict';
import { worth } from '../../web/src/features/sums.ts';

const at = (text) => worth(text, (n) => ({ width: 40, in: undefined }[n]));

test('number boxes take units, variables and sums', () => {
  const is = (text, n) => assert.ok(Math.abs(at(text) - n) < 1e-9, `${text} gave ${at(text)}`);
  is('25', 25);
  is('-2.5 mm', -2.5);
  is('1 in', 25.4);
  is('(3.7-1.25) mm', 2.45);
  is('5 mm + 1 cm', 15);
  is('#width/2 - 3 mm', 17);
  is('-width', -40);
  is('2*(1 + 3)^2', 32);
  is('-2^2', -4);
  is('sqrt(16) mm * 2', 8);
  is('max(3, width)', 40);
  is('width*sin(30 deg)', 20);
  is('1 rad', 180 / Math.PI);
  is('1.5e1 mm', 15);
  for (const text of ['', '5 mm +', 'height', '3 apples', '(2', '1/0', 'constructor', '2 3']) assert.equal(at(text), null, text);
});
