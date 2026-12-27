import { describe, expect, it } from 'vitest';
import type { Catalog, CatalogProduct, GalleryCard } from '../src/types/promo.js';
import {
  diffPromos,
  matchPromos,
  namesAgree,
  numberKey,
  splitName,
  validatePromos,
} from '../src/promos/match-promos.js';

const mkCard = (cardCode: string, partial: Partial<GalleryCard> = {}): GalleryCard => ({
  cardCode,
  setCode: cardCode.split('-')[0],
  name: 'X',
  cardType: 'Unit',
  cardTypeLabels: ['Unit'],
  tags: [],
  rarity: 'Common',
  ...partial,
});

const GALLERY: GalleryCard[] = [
  mkCard('ogn-066-298', { name: 'Ahri', fullName: 'Ahri, Alluring', cardTypeLabels: ['Unit', 'Champion'] }),
  mkCard('ogn-066a-298', { name: 'Ahri', fullName: 'Ahri, Alluring', rarity: 'Showcase' }),
  mkCard('ogn-255-298', { name: 'Nine-Tailed Fox', cardType: 'Legend', cardTypeLabels: ['Legend'], tags: ['Ahri'] }),
  mkCard('ogn-299-star-298', { name: 'Daughter of the Void', cardType: 'Legend', cardTypeLabels: ['Legend'], tags: ["Kai'Sa"], rarity: 'Showcase' }),
  mkCard('ogn-007-298', { name: 'Fury Rune', cardType: 'Rune', cardTypeLabels: ['Rune', 'Basic'] }),
  mkCard('ogs-017-024', { name: 'Dark Child, Starter', cardType: 'Legend', cardTypeLabels: ['Legend'], tags: ['Annie'] }),
];

let nextId = 1;
const mkProduct = (
  name: string,
  number: string | null,
  type = 'Unit',
  partial: Partial<CatalogProduct> = {},
): CatalogProduct => ({
  productId: nextId++,
  name,
  attributes: {
    ...(number ? { Number: number } : {}),
    Rarity: 'Promo',
    'Card Type': type,
  },
  finishes: ['Foil'],
  ...partial,
});

const catalogOf = (abbreviation: string, products: CatalogProduct[]): Catalog => ({
  fetchedAt: '2026-01-01T00:00:00.000Z',
  groups: [{ groupId: 1, name: `Group ${abbreviation}`, abbreviation, products }],
});

describe('numberKey', () => {
  it.each([
    ['066/298', '66'],
    ['ogn-066-298', '66'],
    ['ogn-066a-298', '66a'],
    ['299*/298', '299*'],
    ['ogn-299-star-298', '299*'],
    ['R04a', 'r4a'],
    ['ven-r04', 'r4'],
    ['T02 // T03', 't2'],
    ['ven-sp1-006', 'sp1'],
  ])('%s → %s', (value, key) => {
    expect(numberKey(value)).toBe(key);
  });
});

describe('splitName', () => {
  it('separates the labels from the name', () => {
    expect(splitName('Lee Sin, Blind Monk (Metal) (Best Of)')).toEqual({
      name: 'Lee Sin, Blind Monk',
      variants: ['Metal', 'Best Of'],
    });
  });
  it('drops a label that only repeats the number', () => {
    expect(splitName('Body Rune (R04a)')).toEqual({ name: 'Body Rune', variants: [] });
  });
});

describe('namesAgree', () => {
  it('ignores accents, apostrophes and small words', () => {
    expect(namesAgree("Kai'Sa Daughter of the Void", 'KaiSa')).toBe(true);
    expect(namesAgree('Seat of Power', 'Hand of Noxus')).toBe(false);
  });
});

describe('matchPromos', () => {
  it('links a promo to the gallery card with its number', () => {
    const { promos, reviews } = matchPromos(
      GALLERY,
      catalogOf('PR', [mkProduct('Ahri, Alluring (Launch Exclusive)', '066/298', 'Champion Unit')]),
    );
    expect(reviews).toEqual([]);
    expect(promos[0]).toMatchObject({
      name: 'Ahri, Alluring',
      variants: ['Launch Exclusive'],
      category: 'promo',
      cardNumber: '066/298',
      baseCardCode: 'ogn-066-298',
      cardTypeLabels: ['Unit', 'Champion'],
      finishes: ['Foil'],
    });
  });

  it('prefers the exact printing, then the regular one', () => {
    const { promos } = matchPromos(
      GALLERY,
      catalogOf('OPP', [
        mkProduct('Ahri, Alluring', '066a/298'),
        mkProduct('Ahri, Alluring', '066b/298'),
      ]),
    );
    expect(promos.map((p) => p.baseCardCode)).toEqual(['ogn-066a-298', 'ogn-066-298']);
  });

  it('finds a legend by champion and title when the number is another series', () => {
    const { promos } = matchPromos(
      GALLERY,
      catalogOf('RFTB', [mkProduct('Ahri, Nine-Tailed Fox', '001*/005', 'Legend')]),
    );
    expect(promos[0]!.baseCardCode).toBe('ogn-255-298');
  });

  it('finds a card the gallery names differently through its number', () => {
    const { promos } = matchPromos(
      GALLERY,
      catalogOf('OPP', [mkProduct('Annie, Dark Child (Metal)', '017/024', 'Legend')]),
    );
    expect(promos[0]!.baseCardCode).toBe('ogs-017-024');
  });

  it('leaves out what the gallery already shows, and sealed products', () => {
    const { promos } = matchPromos(
      GALLERY,
      catalogOf('OGN', [
        mkProduct('Ahri, Alluring', '066/298'),
        mkProduct("Kai'Sa, Daughter of the Void (Signature)", '299*/298', 'Legend'),
        mkProduct('Origins Booster Box', null, '', { attributes: {} }),
        mkProduct('Ahri, Alluring (Oversized)', '066/298'),
        mkProduct('Fury Rune (B)', '007b/298', 'Rune'),
      ]),
    );
    expect(promos.map((p) => [p.name, p.variants, p.category, p.baseCardCode])).toEqual([
      ['Ahri, Alluring', ['Oversized'], 'unlisted', 'ogn-066-298'],
      ['Fury Rune', ['B'], 'unlisted', 'ogn-007-298'],
    ]);
  });

  it('reports a number that belongs to another card and falls back to the name', () => {
    const { promos, reviews } = matchPromos(
      GALLERY,
      catalogOf('PR', [mkProduct('Fury Rune', '066/298', 'Rune')]),
    );
    expect(promos[0]!.baseCardCode).toBe('ogn-007-298');
    expect(reviews.map((r) => r.reason)).toEqual(['same-number-other-name']);
  });

  it('never drops an unknown group silently', () => {
    const { promos, reviews } = matchPromos(
      GALLERY,
      catalogOf('NEW', [mkProduct('Ahri, Alluring', '066/298')]),
    );
    expect(promos).toEqual([]);
    expect(reviews.map((r) => r.reason)).toEqual(['unknown-group']);
  });

  it('reports a card without gallery counterpart, but not a token', () => {
    const { promos, reviews } = matchPromos(
      GALLERY,
      catalogOf('PR', [
        mkProduct('Somebody New', '001/003'),
        mkProduct('Mech // Buff', 'T01', 'Unit;Token'),
      ]),
    );
    expect(promos.map((p) => p.baseCardCode)).toEqual([null, null]);
    expect(promos[1]).toMatchObject({ cardType: 'Unit', cardTypeLabels: ['Unit', 'Token'] });
    expect(reviews.map((r) => r.name)).toEqual(['Somebody New']);
  });
});

describe('validatePromos', () => {
  const { promos } = matchPromos(
    GALLERY,
    catalogOf('PR', [mkProduct('Ahri, Alluring', '066/298')]),
  );
  it('accepts a sound list', () => {
    expect(validatePromos(promos, GALLERY, 1)).toEqual([]);
  });
  it('refuses duplicates, dangling links and truncated lists', () => {
    expect(validatePromos([...promos, ...promos], GALLERY, 0)).toHaveLength(1);
    expect(validatePromos(promos, [], 0)).toHaveLength(1);
    expect(validatePromos(promos, GALLERY, 400)).toEqual(['only 1 promos, there were 400']);
    expect(validatePromos([], GALLERY, 0)).toEqual(['no promo at all']);
  });
});

describe('diffPromos', () => {
  it('counts what is new, changed and missing', () => {
    const { promos } = matchPromos(
      GALLERY,
      catalogOf('PR', [
        mkProduct('Ahri, Alluring', '066/298'),
        mkProduct('Ahri, Alluring (Metal)', '066/298'),
        mkProduct('Fury Rune', '007/298', 'Rune'),
      ]),
    );
    const [kept, dropped, added] = promos;
    const now = [{ ...kept!, finishes: ['Normal', 'Foil'] }, added!];
    const changes = diffPromos([kept!, dropped!], now);
    expect(changes.counts).toEqual({ total: 2, new: 1, changed: 1, missing: 1 });
    expect(changes.changed[0]!.keys).toEqual(['finishes']);
    expect(diffPromos(now, now).counts).toEqual({ total: 2, new: 0, changed: 0, missing: 0 });
  });
});
