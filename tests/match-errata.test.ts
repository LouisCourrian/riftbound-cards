import { describe, expect, it } from 'vitest';
import type { NormalizedCard } from '../src/types/card.js';
import type { CardErrata } from '../src/types/errata.js';
import { matchErrata } from '../src/normalize/match-errata.js';

const mkCard = (partial: Partial<NormalizedCard>): NormalizedCard => ({
  name: 'X',
  scrapedAt: '2026-01-01T00:00:00.000Z',
  hasErrata: false,
  abilityCorrected: null,
  abilityEffective: null,
  matchedErrataCode: null,
  ...partial,
});

describe('matchErrata', () => {
  it('applies ability_effective = corrected when available', () => {
    const cards: NormalizedCard[] = [
      mkCard({
        cardCode: 'ven-002-166',
        cardSet: 'Vendetta',
        cardNumber: '002-166',
        name: 'Blade Twirler',
        abilityOriginal: 'old text',
      }),
    ];
    const errata: CardErrata[] = [
      {
        cardName: 'Blade Twirler',
        cardSet: 'Vendetta',
        cardNumber: '002-166',
        corrected: 'new corrected text',
      },
    ];
    const { cards: out, reviews } = matchErrata(cards, errata);
    expect(reviews).toHaveLength(0);
    expect(out[0]!.abilityCorrected).toBe('new corrected text');
    expect(out[0]!.abilityEffective).toBe('new corrected text');
    expect(out[0]!.hasErrata).toBe(true);
  });

  it('matches by card_set + card_number when both are provided', () => {
    const cards: NormalizedCard[] = [
      mkCard({
        cardSet: 'Vendetta',
        cardNumber: '002-166',
        setCode: 'ven',
        name: 'Blade Twirler',
      }),
      mkCard({
        cardSet: 'Origin',
        cardNumber: '002-166',
        setCode: 'ogn',
        name: 'Another Card With Same Number',
      }),
    ];
    const errata: CardErrata[] = [
      {
        cardName: 'Blade Twirler',
        cardSet: 'Vendetta',
        cardNumber: '002-166',
        corrected: 'fix',
      },
    ];
    const { cards: out, reviews } = matchErrata(cards, errata);
    expect(reviews).toHaveLength(0);
    expect(out[0]!.hasErrata).toBe(true);
    expect(out[1]!.hasErrata).toBe(false);
  });

  it('matches by name when the name is unique', () => {
    const cards: NormalizedCard[] = [
      mkCard({ name: 'Blade Twirler', cardSet: 'Vendetta' }),
      mkCard({ name: 'Different Card', cardSet: 'Vendetta' }),
    ];
    const errata: CardErrata[] = [
      { cardName: 'Blade Twirler', corrected: 'fix' },
    ];
    const { cards: out, reviews } = matchErrata(cards, errata);
    expect(reviews).toHaveLength(0);
    expect(out[0]!.hasErrata).toBe(true);
  });

  it('flags ambiguity when two cards share the name and no other key is given', () => {
    const cards: NormalizedCard[] = [
      mkCard({ name: 'Recruit', cardSet: 'Vendetta', cardNumber: '001' }),
      mkCard({ name: 'Recruit', cardSet: 'Origin', cardNumber: '077' }),
    ];
    const errata: CardErrata[] = [{ cardName: 'Recruit', corrected: 'fix' }];
    const { cards: out, reviews } = matchErrata(cards, errata);
    expect(out.every((c) => !c.hasErrata)).toBe(true);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.reason).toBe('errata-multiple-card-matches');
  });

  it('flags when no card matches an errata', () => {
    const cards: NormalizedCard[] = [
      mkCard({ name: 'Blade Twirler', cardSet: 'Vendetta' }),
    ];
    const errata: CardErrata[] = [
      { cardName: 'Nonexistent Card', cardSet: 'Vendetta', cardNumber: '999', corrected: 'fix' },
    ];
    const { reviews } = matchErrata(cards, errata);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.reason).toBe('errata-no-card-match');
  });

  it('flags original text mismatch', () => {
    const cards: NormalizedCard[] = [
      mkCard({
        cardSet: 'Vendetta',
        cardNumber: '002-166',
        name: 'Blade Twirler',
        abilityOriginal: 'foo bar',
      }),
    ];
    const errata: CardErrata[] = [
      {
        cardName: 'Blade Twirler',
        cardSet: 'Vendetta',
        cardNumber: '002-166',
        original: 'completely different text',
        corrected: 'fix',
      },
    ];
    const { reviews } = matchErrata(cards, errata);
    expect(reviews.some((r) => r.reason === 'errata-original-mismatch')).toBe(true);
  });
});
