/**
 * Put back the cards the Card Gallery hides behind a duplicate.
 *
 * The gallery lists its cards by name, in slices, and cards with the same name
 * have no fixed order between them. When a slice ends in the middle of such a
 * group, one card can be listed twice and another not at all. It happened to
 * the four Jax cards for days in December 2026: 1408 entries, 1407 cards, and
 * the missing one changed with the hour.
 *
 * A duplicate is the proof that a card of the same name is hidden, so that
 * card is taken from the database, as it was last seen. A card that goes
 * missing without a duplicate is left missing: it may really be gone.
 */

import type { RawGalleryCard } from '../types/card.js';
import type { ReviewEntry } from '../types/errata.js';

/** For every code listed more than once, how many times too many. */
export function extraCopies(codes: string[]): Record<string, number> {
  const extra: Record<string, number> = {};
  const seen = new Set<string>();
  for (const code of codes) {
    if (seen.has(code)) extra[code] = (extra[code] ?? 0) + 1;
    seen.add(code);
  }
  return extra;
}

export function restoreHiddenCards(
  scraped: RawGalleryCard[],
  extra: Record<string, number>,
  known: RawGalleryCard[],
): { cards: RawGalleryCard[]; reviews: ReviewEntry[] } {
  const byCode = new Map(scraped.map((c) => [c.cardCode, c]));

  const hiddenByName = new Map<string, number>();
  for (const [code, count] of Object.entries(extra)) {
    const name = byCode.get(code)?.name;
    if (name) hiddenByName.set(name, (hiddenByName.get(name) ?? 0) + count);
  }

  const restored: RawGalleryCard[] = [];
  const reviews: ReviewEntry[] = [];
  for (const [name, hidden] of hiddenByName) {
    const absent = known.filter(
      (c) => c.cardCode && c.name === name && !byCode.has(c.cardCode),
    );
    if (absent.length > 0 && absent.length <= hidden) {
      restored.push(...absent);
      for (const card of absent) {
        reviews.push({
          reason: 'card-restored',
          message: `The gallery listed another "${name}" twice and skipped ${card.cardCode}: kept as last seen`,
          cardName: name,
          cardCode: card.cardCode,
          details: { lastSeen: card.scrapedAt },
        });
      }
    } else {
      // never seen before, or more absent cards than duplicates: do not guess
      reviews.push({
        reason: 'card-hidden-by-duplicate',
        message: `The gallery listed a "${name}" twice, so it skipped another card, but ${absent.length} known cards could be the one`,
        cardName: name,
        details: { hidden, candidates: absent.map((c) => c.cardCode) },
      });
    }
  }
  return { cards: [...scraped, ...restored], reviews };
}
