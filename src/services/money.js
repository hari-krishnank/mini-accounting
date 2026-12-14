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

export { Decimal };
