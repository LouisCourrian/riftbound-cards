/**
 * Normalize a `RawGalleryCard` into a `NormalizedCard`.
 *
 * Normalization here is intentionally light:
 *   - trim + collapse whitespace on string fields;
 *   - coerce `[NO TEXT]` → null on `abilityOriginal`;
 *   - populate `powerSymbolsRaw` from `powerRaw`;
 *   - default `hasErrata` to false and `abilityEffective` to `abilityOriginal`.
 *
 * Errata matching is a separate step (`match-errata.ts`) that runs after
 * normalization.
 *
 * We never translate, drop, or invent data — the raw values remain
 * accessible for anything the pipeline downstream needs.
 */

import type { RawGalleryCard, NormalizedCard } from '../types/card.js';
import { parseNumber } from './parse-cost.js';

/**
 * Collapse runs of whitespace into a single space and trim.
 * Preserves newlines as `\n`, treating each line as a mini string.
 */
export function normalizeWhitespace(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/[\t ]+/g, ' ').trim())
    .filter((_line, i, arr) => !(arr[i] === '' && arr[i - 1] === ''))
    .join('\n')
    .trim();
}

/**
 * Canonical form for name / ability comparisons (errata matching).
 *   - NFD normalize + strip combining marks (drops accents);
 *   - fold typographic quotes / dashes / ellipsis to ASCII equivalents so
 *     `it's` (U+2019) compares equal to `it's` (U+0027);
 *   - lowercase;
 *   - fold `,` and `-` between words into whitespace so
 *     "Dark Child, Starter" == "Dark Child - Starter";
 *   - collapse whitespace;
 *   - strip trailing punctuation.
 */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .toLowerCase()
    .replace(/\s*[,-]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:!?]+$/g, '')
    .trim();
}

/** Re-export so tests can pull everything from one module. */
export { parseNumber };

function cleanStr(v: string | null | undefined): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = normalizeWhitespace(v);
  return s.length ? s : undefined;
}

function cleanArray(arr: string[] | undefined): string[] | undefined {
  if (!arr) return undefined;
  const cleaned: string[] = [];
  for (const item of arr) {
    const c = normalizeWhitespace(item);
    if (c) cleaned.push(c);
  }
  return cleaned.length ? cleaned : undefined;
}

/**
 * Apply lightweight normalization. Does NOT apply errata — that happens
 * downstream in `match-errata.ts`.
 */
export function normalizeCard(raw: RawGalleryCard): NormalizedCard {
  const name = cleanStr(raw.name) ?? raw.name;
  const subtitle = cleanStr(raw.subtitle ?? undefined);
  const fullName = cleanStr(raw.fullName ?? undefined);

  const cardTypeLabels = cleanArray(raw.cardTypeLabels);
  // Primary card type is either the first label if we have any, or whatever
  // the scraper already picked. Kept redundant so validation can verify
  // `cardType` is always inside `cardTypeLabels`.
  const cardType = cleanStr(raw.cardType) ?? cardTypeLabels?.[0];

  const tags = cleanArray(raw.tags);

  // A card can print several domain symbols. `domain` stays the first one so
  // consumers reading it as a plain string keep working; `domains` carries the
  // full list. Older raw scrapes predate `domains` — fall back to `domain`.
  const domains =
    cleanArray(raw.domains) ??
    (cleanStr(raw.domain) ? [cleanStr(raw.domain)!] : undefined);
  const domain = domains?.[0] ?? cleanStr(raw.domain);

  const abilityOriginal = normalizeAbility(raw.abilityOriginal);

  // Build the shape explicitly (no spread) so removed fields in older raw
  // scrapes don't leak through as ghost columns.
  const normalized: NormalizedCard = {
    sourceCardId: cleanStr(raw.sourceCardId),
    cardCode: cleanStr(raw.cardCode),
    name,
    subtitle,
    fullName,
    setCode: cleanStr(raw.setCode),
    cardSet: cleanStr(raw.cardSet),
    cardNumber: cleanStr(raw.cardNumber),
    rarity: cleanStr(raw.rarity),
    domain,
    domains,
    cardType,
    cardTypeLabels,
    tags,
    energy: coerceIntOrNull(raw.energy),
    power: coerceIntOrNull(raw.power),
    might: coerceIntOrNull(raw.might),
    abilityOriginal,
    artist: cleanStr(raw.artist ?? undefined) ?? null,
    imageUrl: cleanStr(raw.imageUrl ?? undefined) ?? null,
    sourceUrl: cleanStr(raw.sourceUrl ?? undefined),
    scrapedAt: raw.scrapedAt,
    abilityCorrected: null,
    abilityEffective: abilityOriginal,
    hasErrata: false,
    matchedErrataCode: null,
  };

  return normalized;
}

function coerceIntOrNull(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (Number.isFinite(value)) return Math.trunc(value);
  return null;
}

function normalizeAbility(v: string | null | undefined): string | null {
  if (!v) return null;
  const cleaned = normalizeWhitespace(v);
  if (!cleaned || cleaned === '[NO TEXT]') return null;
  return cleaned;
}
