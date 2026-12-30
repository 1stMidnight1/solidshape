import test from 'node:test';
import assert from 'node:assert/strict';
import { lengthIn, namedIn, numberOf, tidy, worth } from '../../web/src/features/sums.ts';

const named = namedIn([{ name: 'width', value: 40, unit: 'mm' }, { name: 'n', value: 3, unit: '' }, { name: 'tilt', value: 30, unit: 'deg' }]);
const near = (got, n, text) => assert.ok(got != null && Math.abs(got - n) < 1e-9, `${text} gave ${got}`);

test('number boxes take units, variables and sums', () => {
  const is = (text, n) => near(worth(text, named), n, text);
  is('25', 25);
  is('-2.5 mm', -2.5);
  is('1 in', 25.4);
  is('(3.7-1.25) mm', 2.45);
  is('5 mm + 1 cm', 15);
  is('#width/2 - 3 mm', 17);
  is('-width', -40);
  is('2 width', 80);
  is('2*(1 + 3)^2', 32);
  is('-2^2', -4);
  is('sqrt(16) mm * 2', 8);
  is('max(3, width)', 40);
  is('width*sin(tilt)', 20);
  is('1 rad', 180 / Math.PI);
  is('1.5e1 mm', 15);
  is('10 mm / 2 mm', 5);
  is('7 % 4', 3);
  is('if(gt(width, 30), 2, n)', 2);
  for (const text of ['', '5 mm +', 'height', '3 apples', '(2', '1/0', 'constructor', 'constructor(2)', 'sin(width)', 'min(1, 2', '2 )']) assert.equal(worth(text, named), null, text);
});

test('sizes in inches are read as they are written', () => {
  const is = (text, n) => near(worth(text, named, 25.4), n * 25.4, text);
  is('1/2 in', 0.5);
  is('1/2"', 0.5);
  is('2 1/8"', 2.125);
  is('-3/4 in', -0.75);
  is(`5' 3"`, 63);
  is('5 ft 3 1/2 in', 63.5);
  is('width + 1', 40 / 25.4 + 1);
  is('max(width, 2)', 2);
  is('round(2.4 in)', 2);
  near(worth('1 in / 1/2 in'), 2);
  near(worth('2,5*10'), 25);
  near(lengthIn('10+5', 25.4), 15 * 25.4);
  near(lengthIn('5 mm + 1', 25.4), 30.4);
  near(lengthIn('width/n', 1, named), 40 / 3);
  assert.equal(lengthIn('3 mm * 2 mm', 1), null);
  near(numberOf('2*3'), 6);
  assert.equal(numberOf('2 mm'), null);
});

test('what has no unit gets that of its box', () => {
  for (const [text, unit, is] of [
    ['25', 'mm', '25 mm'], ['1/2"', 'mm', '1/2"'], ['.5"', 'in', '.5 in'], ['3/4', 'in', '3/4 in'], ['1 1/2', 'in', '1 1/2 in'], ['2,5', 'mm', '2,5 mm'], ['(10+5)/2', 'mm', '((10+5)/2) mm'],
    ['#width/2', 'mm', 'width/2'], ['2*3', '', '2*3'], ['4', '', '4'], ['45°', 'deg', '45 deg'], ['5 mm +', 'mm', null], ['3 < 4', 'mm', null], ['', 'mm', null],
    ['1e-1', 'in', '0.1 in'], ['1,000', 'mm', null], ['12,500 mm', 'mm', null], ['0,125', 'in', '0,125 in'], ['max(1,200)', 'mm', 'max(1,200)'],
  ]) assert.equal(tidy(text, unit), is, text);
  near(worth(tidy('(10+5)/2', 'in'), named, 25.4), 7.5 * 25.4);
  near(worth(tidy('3/4', 'in')), 0.75 * 25.4);
});
