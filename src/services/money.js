// All money maths goes through this file (AGENTS.md "Money rules", SPEC.md §4).
// Database: integer cents. API: decimal strings with 2 places, e.g. "1566.83".
import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** "125.5" → 12550. Rounds half-up to the cent. */
export function toCents(value) {
  return new Decimal(value).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/** 12550 → "125.50". Exact: Decimal#toFixed works on the decimal value, not a float. */
export function fromCents(cents) {
  return new Decimal(cents ?? 0).dividedBy(100).toFixed(2);
}

/** Rounds a Decimal to whole cents, half-up. */
export function roundCents(d) {
  return d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/** "1566.83" style display with thousands separators, for messages: 156683 → "1,566.83". */
export function formatCents(cents) {
  const [whole, frac] = fromCents(Math.abs(cents)).split('.');
  return `${cents < 0 ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}

/**
 * One invoice line (SPEC.md §4.2). Each step is rounded half-up to the cent:
 *   amount   = qty × rate
 *   discount = amount × discount% ÷ 100
 *   net      = amount − discount
 *   vat      = net × VAT% ÷ 100
 *   total    = net + vat
 * qty, discountPct and vatPct are decimal strings; rateCents is an integer.
 */
export function lineCalc({ qty, rateCents, discountPct = '0', vatPct = '0' }) {
  const amountCents = roundCents(new Decimal(qty).times(rateCents));
  const discountCents = roundCents(new Decimal(amountCents).times(discountPct).dividedBy(100));
  const netCents = amountCents - discountCents; // integers: exact
  const vatCents = roundCents(new Decimal(netCents).times(vatPct).dividedBy(100));
  const totalCents = netCents + vatCents;
  return { amountCents, discountCents, netCents, vatCents, totalCents };
}

/** Invoice totals = the sum of the ROUNDED line values. */
export function sumLines(lines) {
  return lines.reduce(
    (t, l) => ({
      amountCents: t.amountCents + l.amountCents,
      discountCents: t.discountCents + l.discountCents,
      netCents: t.netCents + l.netCents,
      vatCents: t.vatCents + l.vatCents,
      totalCents: t.totalCents + l.totalCents,
    }),
    { amountCents: 0, discountCents: 0, netCents: 0, vatCents: 0, totalCents: 0 },
  );
}

/**
 * Rounds a total to a step ('0.05' or '1.00'), half-up. Returns the rounded total and the
 * difference that goes to the Round Off account (can be negative).
 */
export function roundTotal(totalCents, step) {
  if (!step || step === 'none') return { roundedCents: totalCents, roundOffCents: 0 };
  const stepCents = toCents(step);
  const roundedCents = roundCents(new Decimal(totalCents).dividedBy(stepCents)) * stepCents;
  return { roundedCents, roundOffCents: roundedCents - totalCents };
}

export { Decimal };
