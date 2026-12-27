import { describe, expect, it } from 'vitest';
import type { RawGalleryCard } from '../src/types/card.js';
import { extraCopies, restoreHiddenCards } from '../src/normalize/restore-hidden-cards.js';

const mkCard = (cardCode: string, name: string, scrapedAt = '2026-12-26'): RawGalleryCard => ({
  cardCode,
  name,
  scrapedAt: `${scrapedAt}T00:00:00.000Z`,
});

const JAX = ['sfd-054-221', 'sfd-054a-221', 'sfd-119-221', 'sfd-119a-221'];
const KNOWN = [
  ...JAX.map((code) => mkCard(code, 'Jax', '2026-12-01')),
  mkCard('sfd-084-221', 'Jayce', '2026-12-01'),
];
const without = (...codes: string[]) =>
  KNOWN.filter((c) => !codes.includes(c.cardCode!)).map((c) => mkCard(c.cardCode!, c.name));

describe('extraCopies', () => {
  it('counts only what is listed again', () => {
    expect(extraCopies(['a', 'b', 'a', 'c', 'a', 'c'])).toEqual({ a: 2, c: 1 });
    expect(extraCopies(['a', 'b'])).toEqual({});
  });
});

describe('restoreHiddenCards', () => {
  it('puts back the card of the same name, as last seen', () => {
    const scraped = without('sfd-119a-221');
    const { cards, reviews } = restoreHiddenCards(scraped, { 'sfd-054a-221': 1 }, KNOWN);
    expect(cards).toHaveLength(5);
    expect(cards.at(-1)).toMatchObject({
      cardCode: 'sfd-119a-221',
      scrapedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(reviews.map((r) => [r.reason, r.cardCode])).toEqual([
      ['card-restored', 'sfd-119a-221'],
    ]);
  });

  it('puts back two cards when the gallery shows two copies too many', () => {
    const { cards } = restoreHiddenCards(
      without('sfd-054-221', 'sfd-119-221'),
      { 'sfd-054a-221': 2 },
      KNOWN,
    );
    expect(cards.map((c) => c.cardCode).sort()).toEqual(KNOWN.map((c) => c.cardCode).sort());
  });

  it('leaves a card of another name missing: it may really be gone', () => {
    const { cards, reviews } = restoreHiddenCards(
      without('sfd-084-221', 'sfd-054-221'),
      { 'sfd-054a-221': 1 },
      KNOWN,
    );
    expect(cards.map((c) => c.cardCode)).not.toContain('sfd-084-221');
    expect(cards.map((c) => c.cardCode)).toContain('sfd-054-221');
    expect(reviews).toHaveLength(1);
  });

  it('does not guess between more cards than there are duplicates', () => {
    const scraped = without('sfd-054-221', 'sfd-119-221');
    const { cards, reviews } = restoreHiddenCards(scraped, { 'sfd-054a-221': 1 }, KNOWN);
    expect(cards).toEqual(scraped);
    expect(reviews.map((r) => r.reason)).toEqual(['card-hidden-by-duplicate']);
  });

  it('reports a hidden card that was never seen before', () => {
    const scraped = [mkCard('sfd-054-221', 'Jax')];
    const { cards, reviews } = restoreHiddenCards(scraped, { 'sfd-054-221': 1 }, []);
    expect(cards).toEqual(scraped);
    expect(reviews.map((r) => r.reason)).toEqual(['card-hidden-by-duplicate']);
  });
});
