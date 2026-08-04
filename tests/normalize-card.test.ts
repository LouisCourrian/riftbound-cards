import { describe, expect, it } from 'vitest';
import type { RawGalleryCard } from '../src/types/card.js';
import {
  normalizeCard,
  normalizeName,
  normalizeWhitespace,
} from '../src/normalize/normalize-card.js';

const base = (partial: Partial<RawGalleryCard>): RawGalleryCard => ({
  name: '',
  scrapedAt: '2026-01-01T00:00:00.000Z',
  ...partial,
});

describe('normalizeWhitespace', () => {
  it('collapses runs of spaces', () => {
    expect(normalizeWhitespace('a    b')).toBe('a b');
  });
  it('preserves single newlines and collapses double blanks', () => {
    expect(normalizeWhitespace('a\n\n\nb')).toBe('a\n\nb');
  });
  it('trims', () => {
    expect(normalizeWhitespace('  a  ')).toBe('a');
  });
});

describe('normalizeName', () => {
  it('lowercases, drops trailing punctuation, and folds comma-subtitles', () => {
    expect(normalizeName('Sona, Harmonious.')).toBe('sona harmonious');
  });
  it('strips accents', () => {
    expect(normalizeName('Naïve Éclair')).toBe('naive eclair');
  });
  it('treats "-" and "," as equivalent separators between words', () => {
    // "Dark Child - Starter" (site) vs "Dark Child, Starter" (errata) must match.
    expect(normalizeName('Dark Child - Starter')).toBe(normalizeName('Dark Child, Starter'));
  });
  it('folds smart quotes to ASCII', () => {
    // "Rek’Sai" (U+2019) vs "Rek'Sai" (U+0027)
    expect(normalizeName('Rek’Sai')).toBe(normalizeName("Rek'Sai"));
  });
});

describe('normalizeCard', () => {
  it('parses Energy = "4" from a numeric field', () => {
    const raw = base({ name: 'X', energy: 4 });
    expect(normalizeCard(raw).energy).toBe(4);
  });

  it('parses Might = "4"', () => {
    const raw = base({ name: 'X', might: 4 });
    expect(normalizeCard(raw).might).toBe(4);
  });

  it('coerces [NO TEXT] ability to null', () => {
    const raw = base({ name: 'Fury Rune', abilityOriginal: '[NO TEXT]' });
    const c = normalizeCard(raw);
    expect(c.abilityOriginal).toBeNull();
    expect(c.abilityEffective).toBeNull();
  });

  it('keeps card_type as first entry of card_type_labels for Unit + Champion', () => {
    const raw = base({
      name: 'Ahri',
      cardType: 'Unit',
      cardTypeLabels: ['Unit', 'Champion'],
    });
    const c = normalizeCard(raw);
    expect(c.cardType).toBe('Unit');
    expect(c.cardTypeLabels).toEqual(['Unit', 'Champion']);
  });

  it('keeps card_type as first entry of card_type_labels for Rune + Basic', () => {
    const raw = base({
      name: 'Fury Rune',
      cardType: 'Rune',
      cardTypeLabels: ['Rune', 'Basic'],
    });
    const c = normalizeCard(raw);
    expect(c.cardType).toBe('Rune');
    expect(c.cardTypeLabels).toEqual(['Rune', 'Basic']);
  });

  it('carries every domain of a bi-domain legend, domain = the first', () => {
    const raw = base({
      name: 'Loose Cannon',
      cardType: 'Legend',
      domain: 'Fury',
      domains: ['Fury', 'Chaos'],
    });
    const c = normalizeCard(raw);
    expect(c.domains).toEqual(['Fury', 'Chaos']);
    expect(c.domain).toBe('Fury');
  });

  it('derives domain from domains when the two disagree', () => {
    const raw = base({ name: 'X', domain: 'Order', domains: ['Chaos', 'Order'] });
    expect(normalizeCard(raw).domain).toBe('Chaos');
  });

  it('backfills domains from a legacy raw scrape that only had domain', () => {
    const raw = base({ name: 'Fury Rune', domain: 'Fury' });
    const c = normalizeCard(raw);
    expect(c.domains).toEqual(['Fury']);
    expect(c.domain).toBe('Fury');
  });

  it('leaves both undefined when the card has no domain at all', () => {
    const c = normalizeCard(base({ name: 'X' }));
    expect(c.domains).toBeUndefined();
    expect(c.domain).toBeUndefined();
  });

  it('starts with hasErrata=false and abilityEffective=original', () => {
    const raw = base({ name: 'X', abilityOriginal: 'do a thing' });
    const c = normalizeCard(raw);
    expect(c.hasErrata).toBe(false);
    expect(c.abilityCorrected).toBeNull();
    expect(c.abilityEffective).toBe('do a thing');
  });
});
