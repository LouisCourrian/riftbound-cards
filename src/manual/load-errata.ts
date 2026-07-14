/**
 * Load errata from two sources and merge them:
 *   - data/manual/card_errata.csv         — human-maintained overrides
 *   - data/raw/errata.raw.json            — auto-scraped from playriftbound
 *
 * Both are validated. The manual CSV always wins on collision (keyed by
 * `<cardSet>||<cardName>`) so a curator can override a scraped entry.
 *
 * Empty lines and rows where every field is blank are silently skipped.
 * A row where `corrected` is empty is a hard error: an errata without a
 * replacement text is not useful.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import type { CardErrata } from '../types/errata.js';

const PROJECT_ROOT = process.cwd();
const CSV_PATH = path.resolve(PROJECT_ROOT, 'data/manual/card_errata.csv');
const SCRAPED_PATH = path.resolve(PROJECT_ROOT, 'data/raw/errata.raw.json');
const OUT_PATH = path.resolve(
  PROJECT_ROOT,
  'data/normalized/card_errata.normalized.json',
);

const EMPTY = z
  .string()
  .transform((s) => s.trim())
  .transform((s) => (s === '' ? undefined : s));

const ErrataRowSchema = z.object({
  errata_code: EMPTY.optional(),
  card_name: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, { message: 'card_name is required' }),
  set_code: EMPTY.optional(),
  card_set: EMPTY.optional(),
  card_number: EMPTY.optional(),
  original: EMPTY.optional(),
  corrected: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, {
      message: 'corrected is required (an errata without replacement text is invalid)',
    }),
  effective_date: EMPTY.optional(),
  source_url: EMPTY.optional(),
});

/**
 * Read + validate the errata CSV. Empty rows are dropped. Non-empty invalid
 * rows are reported to stderr and included in the thrown error so the user
 * can fix them in bulk.
 */
export async function loadErrataCsv(csvPath = CSV_PATH): Promise<CardErrata[]> {
  const buf = await fs.readFile(csvPath, 'utf8').catch(() => '');
  if (!buf.trim()) return [];

  type RawRow = Record<string, string>;
  const rows = parse(buf, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  }) as RawRow[];

  const errors: string[] = [];
  const out: CardErrata[] = [];

  rows.forEach((row, idx) => {
    // Rows where EVERY column is empty are ignored silently.
    const allEmpty = Object.values(row).every((v) => (v ?? '').trim() === '');
    if (allEmpty) return;

    const parsed = ErrataRowSchema.safeParse(row);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((e) => `${e.path.join('.')}: ${e.message}`)
        .join('; ');
      errors.push(`row ${idx + 2} (${row['card_name'] ?? '<no name>'}): ${summary}`);
      return;
    }
    const r = parsed.data;
    out.push({
      errataCode: r.errata_code,
      cardName: r.card_name,
      setCode: r.set_code,
      cardSet: r.card_set,
      cardNumber: r.card_number,
      original: r.original ?? null,
      corrected: r.corrected,
      effectiveDate: r.effective_date ?? null,
      sourceUrl: r.source_url ?? null,
    });
  });

  if (errors.length > 0) {
    const message = `Errata CSV has ${errors.length} invalid row(s):\n  - ${errors.join('\n  - ')}`;
    throw new Error(message);
  }

  return out;
}

/**
 * Load the auto-scraped errata JSON (produced by
 * `src/scrape/errata.scraper.ts`). Missing file is not an error — the CSV
 * layer is still usable on its own.
 */
export async function loadScrapedErrata(
  scrapedPath = SCRAPED_PATH,
): Promise<CardErrata[]> {
  const buf = await fs.readFile(scrapedPath, 'utf8').catch(() => '');
  if (!buf.trim()) return [];
  const parsed = JSON.parse(buf) as unknown;
  if (!Array.isArray(parsed)) return [];
  // Basic shape guard — reject rows missing `cardName` or `corrected`.
  const out: CardErrata[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (typeof r['cardName'] !== 'string' || !r['cardName'].trim()) continue;
    if (typeof r['corrected'] !== 'string' || !r['corrected'].trim()) continue;
    out.push({
      errataCode: typeof r['errataCode'] === 'string' ? r['errataCode'] : undefined,
      cardName: r['cardName'],
      setCode: typeof r['setCode'] === 'string' ? r['setCode'] : undefined,
      cardSet: typeof r['cardSet'] === 'string' ? r['cardSet'] : undefined,
      cardNumber: typeof r['cardNumber'] === 'string' ? r['cardNumber'] : undefined,
      original: typeof r['original'] === 'string' ? r['original'] : null,
      corrected: r['corrected'],
      effectiveDate:
        typeof r['effectiveDate'] === 'string' ? r['effectiveDate'] : null,
      sourceUrl: typeof r['sourceUrl'] === 'string' ? r['sourceUrl'] : null,
    });
  }
  return out;
}

/**
 * Merge the manual CSV and the scraped JSON. Manual entries override scraped
 * ones on a `<cardSet>||<cardName>` key so a curator can always take control.
 */
export function mergeErrata(
  scraped: CardErrata[],
  manual: CardErrata[],
): CardErrata[] {
  const key = (e: CardErrata): string =>
    `${(e.cardSet ?? '').toLowerCase()}||${e.cardName.toLowerCase()}`;
  const merged = new Map<string, CardErrata>();
  for (const e of scraped) merged.set(key(e), e);
  for (const e of manual) merged.set(key(e), e); // manual wins
  return Array.from(merged.values());
}

/** Convenience alias exposed for the build script. */
export async function loadAndPersistErrata(): Promise<CardErrata[]> {
  const [manual, scraped] = await Promise.all([
    loadErrataCsv(),
    loadScrapedErrata(),
  ]);
  const merged = mergeErrata(scraped, manual);
  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

// If run as a script (`tsx src/manual/load-errata.ts`), just persist.
if (import.meta.url === `file://${process.argv[1]?.split(path.sep).join('/')}`) {
  loadAndPersistErrata()
    .then((errata) => {
      console.log(
        `Loaded ${errata.length} errata → ${path.relative(PROJECT_ROOT, OUT_PATH)}`,
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
