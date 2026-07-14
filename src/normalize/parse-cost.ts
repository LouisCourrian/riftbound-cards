/**
 * Numeric/cost parsing helpers.
 *
 * Riftbound's stat fields (Energy, Power, Might) usually come through as
 * plain integers, but we accept any leading integer (surrounded by
 * whitespace or a symbol) and refuse anything else.
 */

/**
 * Parse `value` as an integer.
 *
 *   "4"     → 4
 *   " 4 "   → 4
 *   "4[S]"  → 4    (leading integer wins)
 *   "[S]4"  → 4
 *   "X"     → null
 *   ""      → null
 *   null    → null
 */
export function parseNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /-?\d+/.exec(trimmed);
  if (!match) return null;
  return parseInt(match[0], 10);
}
