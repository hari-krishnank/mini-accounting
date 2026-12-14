// T15: money maths (SPEC.md §4)
import { describe, it, expect } from 'vitest';
import { toCents, fromCents, lineCalc, sumLines } from '../src/services/money.js';

describe('toCents / fromCents', () => {
  it.each([
    ['0', 0],
    ['1', 100],
    ['125.5', 12550],
    ['99.99', 9999],
    ['1.005', 101], // half-up at the cent
    ['1.004', 100],
    ['9999999999.99', 999999999999],
  ])('toCents(%j) = %i', (s, cents) => {
    expect(toCents(s)).toBe(cents);
  });

  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [12550, '125.50'],
    [156683, '1566.83'],
    [-56683, '-566.83'],
    [999999999999, '9999999999.99'],
  ])('fromCents(%i) = %j', (cents, s) => {
    expect(fromCents(cents)).toBe(s);
  });
});

describe('lineCalc: the worked example from the brief', () => {
  it('Item A: 10 × 125.50, 5% discount, 5% VAT', () => {
    expect(lineCalc({ qty: '10', rateCents: 12550, discountPct: '5', vatPct: '5' })).toEqual({
      amountCents: 125500,
      discountCents: 6275,
      netCents: 119225,
      vatCents: 5961, // 59.6125 → 59.61
      totalCents: 125186,
    });
  });

  it('Item B: 3 × 99.99, no discount, 5% VAT (14.9985 rounds half-up to 15.00)', () => {
    expect(lineCalc({ qty: '3', rateCents: 9999, discountPct: '0', vatPct: '5' })).toEqual({
      amountCents: 29997,
      discountCents: 0,
      netCents: 29997,
      vatCents: 1500,
      totalCents: 31497,
    });
  });

  it('invoice totals are the sum of the rounded lines: 1,492.22 / 74.61 / 1,566.83', () => {
    const lines = [
      lineCalc({ qty: '10', rateCents: 12550, discountPct: '5', vatPct: '5' }),
      lineCalc({ qty: '3', rateCents: 9999, discountPct: '0', vatPct: '5' }),
    ];
    const t = sumLines(lines);
    expect(fromCents(t.netCents)).toBe('1492.22');
    expect(fromCents(t.vatCents)).toBe('74.61');
    expect(fromCents(t.totalCents)).toBe('1566.83');
    expect(fromCents(t.amountCents)).toBe('1554.97');
    expect(fromCents(t.discountCents)).toBe('62.75');
  });
});

describe('lineCalc edge cases', () => {
  it('defaults discount and VAT to 0', () => {
    expect(lineCalc({ qty: '2', rateCents: 1000 })).toMatchObject({
      netCents: 2000,
      vatCents: 0,
      totalCents: 2000,
    });
  });

  it('fractional quantity: 0.001 × 0.01 rounds to 0 cents', () => {
    expect(lineCalc({ qty: '0.001', rateCents: 1 }).amountCents).toBe(0);
  });

  it('fractional quantity half-up: 1.5 × 0.01 = 0.015 → 0.02', () => {
    expect(lineCalc({ qty: '1.5', rateCents: 1 }).amountCents).toBe(2);
  });

  it('a large line stays exact: 1,000 × 9,999,999.99 at 5% VAT', () => {
    const r = lineCalc({ qty: '1000', rateCents: 999999999, vatPct: '5' });
    expect(r.amountCents).toBe(999999999000);
    expect(r.vatCents).toBe(49999999950);
    expect(fromCents(r.totalCents)).toBe('10499999989.50');
  });

  it('avoids the classic float error (0.1 + 0.2)', () => {
    const t = sumLines([lineCalc({ qty: '1', rateCents: 10 }), lineCalc({ qty: '1', rateCents: 20 })]);
    expect(fromCents(t.totalCents)).toBe('0.30');
  });

  it('100% discount leaves 0', () => {
    expect(lineCalc({ qty: '3', rateCents: 999, discountPct: '100', vatPct: '5' })).toMatchObject({
      netCents: 0,
      vatCents: 0,
      totalCents: 0,
    });
  });
});
