import { describe, expect, it } from 'vitest';
import { mergeErrata } from '../src/manual/load-errata.js';
import type { CardErrata } from '../src/types/errata.js';

describe('mergeErrata', () => {
  it('keeps entries unique to each source', () => {
    const scraped: CardErrata[] = [
      { cardName: 'Ava Achiever', cardSet: 'Origins', corrected: 'scraped-A' },
    ];
    const manual: CardErrata[] = [
      { cardName: 'Blade Twirler', cardSet: 'Vendetta', corrected: 'manual-B' },
    ];
    const out = mergeErrata(scraped, manual);
    expect(out).toHaveLength(2);
    expect(out.find((e) => e.cardName === 'Ava Achiever')!.corrected).toBe('scraped-A');
    expect(out.find((e) => e.cardName === 'Blade Twirler')!.corrected).toBe('manual-B');
  });

  it('manual entry wins on collision', () => {
    const scraped: CardErrata[] = [
      { cardName: 'Sona', cardSet: 'Vendetta', corrected: 'scraped-text' },
    ];
    const manual: CardErrata[] = [
      { cardName: 'Sona', cardSet: 'Vendetta', corrected: 'manual-text' },
    ];
    const out = mergeErrata(scraped, manual);
    expect(out).toHaveLength(1);
    expect(out[0]!.corrected).toBe('manual-text');
  });

  it('collision key is case-insensitive on cardName / cardSet', () => {
    const scraped: CardErrata[] = [
      { cardName: 'sona', cardSet: 'vendetta', corrected: 'scraped' },
    ];
    const manual: CardErrata[] = [
      { cardName: 'Sona', cardSet: 'Vendetta', corrected: 'manual' },
    ];
    const out = mergeErrata(scraped, manual);
    expect(out).toHaveLength(1);
    expect(out[0]!.corrected).toBe('manual');
  });
});
