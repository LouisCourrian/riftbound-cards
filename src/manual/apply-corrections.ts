/**
 * Hand-checked corrections of the values the Card Gallery gets wrong.
 *
 * `data/manual/card_errata.csv` holds official rewordings; this layer holds
 * something else: gallery data that contradicts the printed card (an Energy
 * cost, a tag, a symbol in the text). Each row of
 * `data/manual/card_corrections.csv` names the value it `expected` to find.
 * When the gallery no longer says that, the row is NOT applied and lands in
 * `review-needed.json`, so an upstream fix is never overwritten.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import type { NormalizedCard } from '../types/card.js';
import type { ReviewEntry } from '../types/errata.js';

const CSV_PATH = path.resolve(process.cwd(), 'data/manual/card_corrections.csv');

const required = (field: string) =>
  z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, { message: `${field} is required` });

const CorrectionRowSchema = z
  .object({
    card_code: required('card_code'),
    /** `energy`: a number. `tags`: a `;`-separated list. `ability`: a fragment of the text. */
    field: z.enum(['energy', 'tags', 'ability']),
    expected: required('expected'),
    corrected: required('corrected'),
    source_url: required('source_url'),
    verified_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'verified_on must be YYYY-MM-DD'),
    note: z.string().optional(),
  })
  .refine((r) => r.expected !== r.corrected, { message: 'corrected equals expected' })
  .refine(
    (r) => r.field !== 'energy' || (/^\d+$/.test(r.expected) && /^\d+$/.test(r.corrected)),
    { message: 'energy values must be whole numbers' },
  );

export type CardCorrection = z.infer<typeof CorrectionRowSchema>;

/** Read + validate the corrections. A missing file means no corrections; a bad row is an error. */
export async function loadCorrections(csvPath = CSV_PATH): Promise<CardCorrection[]> {
  const buf = await fs.readFile(csvPath, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return '';
    throw err;
  });
  if (!buf.trim()) return [];
  const rows = parse(buf, { columns: true, skip_empty_lines: true, trim: true }) as unknown[];
  const errors: string[] = [];
  const out: CardCorrection[] = [];
  rows.forEach((row, idx) => {
    const parsed = CorrectionRowSchema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
    else errors.push(`row ${idx + 2}: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  });
  if (errors.length > 0) {
    throw new Error(`Corrections CSV has ${errors.length} invalid row(s):\n  - ${errors.join('\n  - ')}`);
  }
  return out;
}

const splitTags = (value: string): string[] =>
  value
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean);

/** The corrected card, or a sentence saying what the gallery holds instead of `expected`. */
function correct(card: NormalizedCard, row: CardCorrection): NormalizedCard | string {
  if (row.field === 'energy') {
    if (card.energy !== Number(row.expected)) return `energy is ${card.energy ?? 'empty'}`;
    return { ...card, energy: Number(row.corrected) };
  }
  if (row.field === 'tags') {
    const tags = card.tags ?? [];
    if (tags.join(';') !== splitTags(row.expected).join(';')) {
      return `tags are ${tags.join(';') || 'empty'}`;
    }
    return { ...card, tags: splitTags(row.corrected) };
  }
  const text = card.abilityOriginal ?? '';
  const found = text.split(row.expected).length - 1;
  if (found !== 1) return `the text holds the fragment ${found} times`;
  const abilityOriginal = text.replace(row.expected, () => row.corrected);
  return { ...card, abilityOriginal, abilityEffective: abilityOriginal };
}

/** Apply every correction, before the errata are matched. Non-mutating. */
export function applyCorrections(
  inputCards: NormalizedCard[],
  corrections: CardCorrection[],
): { cards: NormalizedCard[]; reviews: ReviewEntry[] } {
  const cards = [...inputCards];
  const reviews: ReviewEntry[] = [];
  for (const row of corrections) {
    const index = cards.findIndex((c) => c.cardCode === row.card_code);
    const card = cards[index];
    const result = card ? correct(card, row) : 'no card has this code';
    if (card && typeof result !== 'string') {
      cards[index] = result;
      continue;
    }
    reviews.push({
      reason: 'correction-not-applied',
      message: `Correction of ${row.card_code} (${row.field}) expected "${row.expected}" — not applied: ${result as string}`,
      cardCode: row.card_code,
      cardName: card?.name,
      details: { field: row.field, expected: row.expected, corrected: row.corrected },
    });
  }
  return { cards, reviews };
}
