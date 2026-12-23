import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { NormalizedCard } from '../src/types/card.js';
import {
  applyCorrections,
  loadCorrections,
  type CardCorrection,
} from '../src/manual/apply-corrections.js';

const mkCard = (partial: Partial<NormalizedCard>): NormalizedCard => ({
  name: 'X',
  cardCode: 'tst-001',
  scrapedAt: '2026-01-01T00:00:00.000Z',
  hasErrata: false,
  abilityCorrected: null,
  abilityEffective: null,
  matchedErrataCode: null,
  ...partial,
});

const mkRow = (partial: Partial<CardCorrection>): CardCorrection => ({
  card_code: 'tst-001',
  field: 'energy',
  expected: '3',
  corrected: '4',
  source_url: 'https://example.test/card.png',
  verified_on: '2026-01-01',
  ...partial,
});

describe('applyCorrections', () => {
  it('corrects the energy and leaves the other cards alone', () => {
    const other = mkCard({ cardCode: 'tst-002', energy: 3 });
    const { cards, reviews } = applyCorrections([mkCard({ energy: 3 }), other], [mkRow({})]);
    expect(reviews).toEqual([]);
    expect(cards[0]!.energy).toBe(4);
    expect(cards[1]).toBe(other);
  });

  it('corrects the tags', () => {
    const row = mkRow({ field: 'tags', expected: 'A;B', corrected: 'C;B' });
    const { cards } = applyCorrections([mkCard({ tags: ['A', 'B'] })], [row]);
    expect(cards[0]!.tags).toEqual(['C', 'B']);
  });

  it('corrects a fragment of the text, in the effective text too', () => {
    const text = '[T]: [Add] [C].';
    const row = mkRow({ field: 'ability', expected: '[Add] [C]', corrected: '[Add] [A]' });
    const { cards } = applyCorrections(
      [mkCard({ abilityOriginal: text, abilityEffective: text })],
      [row],
    );
    expect(cards[0]!.abilityOriginal).toBe('[T]: [Add] [A].');
    expect(cards[0]!.abilityEffective).toBe('[T]: [Add] [A].');
    expect(cards[0]!.hasErrata).toBe(false);
  });

  it('does not touch a value the gallery has changed, and says so', () => {
    const card = mkCard({ energy: 4 });
    const { cards, reviews } = applyCorrections([card], [mkRow({ corrected: '5' })]);
    expect(cards[0]).toBe(card);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.reason).toBe('correction-not-applied');
    expect(reviews[0]!.message).toContain('energy is 4');
  });

  it('does not touch a text holding the fragment twice', () => {
    const card = mkCard({ abilityOriginal: '[C] or [C]' });
    const row = mkRow({ field: 'ability', expected: '[C]', corrected: '[A]' });
    const { cards, reviews } = applyCorrections([card], [row]);
    expect(cards[0]).toBe(card);
    expect(reviews[0]!.message).toContain('2 times');
  });

  it('reports a card code nobody has', () => {
    const { reviews } = applyCorrections([], [mkRow({})]);
    expect(reviews[0]!.message).toContain('no card has this code');
  });
});

describe('loadCorrections', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true });
  });
  const write = async (rows: string): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corrections-'));
    dirs.push(dir);
    const file = path.join(dir, 'c.csv');
    await fs.writeFile(
      file,
      `card_code,field,expected,corrected,source_url,verified_on,note\n${rows}`,
    );
    return file;
  };

  it('reads the repository file, each printing named once per field', async () => {
    const rows = await loadCorrections();
    expect(rows.length).toBeGreaterThan(0);
    const keys = rows.map((r) => `${r.card_code}/${r.field}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('refuses a row without a source, an unknown field and an energy that is no number', async () => {
    const file = await write(
      'a,energy,3,4,,2026-01-01,\nb,might,3,4,u,2026-01-01,\nc,energy,3,four,u,2026-01-01,\n',
    );
    await expect(loadCorrections(file)).rejects.toThrow('3 invalid row(s)');
  });

  it('treats a missing file as no corrections', async () => {
    expect(await loadCorrections(path.join(os.tmpdir(), 'no-such-corrections.csv'))).toEqual([]);
  });
});
