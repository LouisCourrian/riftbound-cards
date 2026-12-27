/**
 * Build `promos.json` and `promos.csv` from the downloaded catalogue and the
 * gallery cards of the SQLite database (run `db:seed` first).
 *
 * The previous `data/exports/promos.json`, when there is one, is what the new
 * list is compared with. Nothing is written if a check fails: the previous
 * files stay as they were.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { stringify } from 'csv-stringify/sync';
import { getPrisma } from '../db/client.js';
import type { Catalog, GalleryCard, PromoCard } from '../types/promo.js';
import { diffPromos, matchPromos, validatePromos } from './match-promos.js';

const PROJECT_ROOT = process.cwd();
const at = (rel: string) => path.resolve(PROJECT_ROOT, rel);
const CATALOG_IN = at('data/raw/promo-catalog.raw.json');
const JSON_OUT = at('data/exports/promos.json');
const CSV_OUT = at('data/exports/promos.csv');
const CHANGES_OUT = at('data/normalized/promo-changes.json');
const REVIEW_OUT = at('data/normalized/promo-review-needed.json');

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as T;
}

async function readGallery(): Promise<GalleryCard[]> {
  const prisma = getPrisma();
  try {
    const rows = await prisma.card.findMany({ orderBy: { cardCode: 'asc' } });
    return rows.map((row) => ({
      cardCode: row.cardCode ?? undefined,
      setCode: row.setCode ?? undefined,
      name: row.name,
      fullName: row.fullName ?? undefined,
      rarity: row.rarity ?? undefined,
      cardType: row.cardType ?? undefined,
      cardTypeLabels: JSON.parse(row.cardTypeLabels ?? '[]') as string[],
      tags: JSON.parse(row.tags ?? '[]') as string[],
    }));
  } finally {
    await prisma.$disconnect();
  }
}

/** The last published list. Absent on the first run, never unreadable. */
async function readPrevious(): Promise<PromoCard[]> {
  try {
    return await readJson<PromoCard[]>(JSON_OUT);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

async function main(): Promise<void> {
  const cards = await readGallery();
  const catalog = await readJson<Catalog>(CATALOG_IN);
  const previous = await readPrevious();

  const { promos, reviews } = matchPromos(cards, catalog);
  const problems = validatePromos(promos, cards, previous.length);
  if (problems.length > 0) {
    throw new Error(`Promos not written:\n  - ${problems.join('\n  - ')}`);
  }
  const changes = diffPromos(previous, promos);

  await fs.mkdir(path.dirname(JSON_OUT), { recursive: true });
  await fs.writeFile(JSON_OUT, JSON.stringify(promos, null, 2), 'utf8');
  const list = (v: string[]) => (v.length > 0 ? JSON.stringify(v) : '');
  await fs.writeFile(
    CSV_OUT,
    stringify(
      promos.map((p) => ({
        promo_code: p.promoCode,
        tcgplayer_id: p.tcgplayerId,
        name: p.name,
        category: p.category,
        series: p.series,
        series_code: p.seriesCode,
        card_number: p.cardNumber ?? '',
        variants: list(p.variants),
        rarity: p.rarity ?? '',
        card_type: p.cardType ?? '',
        card_type_labels: list(p.cardTypeLabels),
        finishes: list(p.finishes),
        base_card_code: p.baseCardCode ?? '',
        source_url: p.sourceUrl,
      })),
      { header: true },
    ),
    'utf8',
  );
  await fs.mkdir(path.dirname(CHANGES_OUT), { recursive: true });
  await fs.writeFile(CHANGES_OUT, JSON.stringify(changes, null, 2), 'utf8');
  await fs.writeFile(REVIEW_OUT, JSON.stringify(reviews, null, 2), 'utf8');

  const c = changes.counts;
  console.log(
    `Promos: ${c.total} (+${c.new} new, ~${c.changed} changed, -${c.missing} missing)`,
  );
  if (reviews.length > 0) {
    console.log(`${reviews.length} to review: ${path.relative(PROJECT_ROOT, REVIEW_OUT)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
