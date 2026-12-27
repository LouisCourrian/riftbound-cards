/**
 * Step 7 — orchestrator.
 *
 * Reads the raw gallery scrape + the manual CSVs, puts back the cards the
 * gallery hid behind a duplicate, runs normalization, the hand-checked
 * corrections and errata matching, writes:
 *   - data/normalized/cards.normalized.json
 *   - data/normalized/review-needed.json
 *   - data/normalized/card_errata.normalized.json
 * and prints the summary the spec asks for.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { RawGalleryCard, NormalizedCard } from '../types/card.js';
import type { ReviewEntry } from '../types/errata.js';
import { normalizeCard } from './normalize-card.js';
import { matchErrata } from './match-errata.js';
import { restoreHiddenCards } from './restore-hidden-cards.js';
import { readKnownCards } from '../db/read-cards.js';
import { loadAndPersistErrata } from '../manual/load-errata.js';
import { applyCorrections, loadCorrections } from '../manual/apply-corrections.js';

const PROJECT_ROOT = process.cwd();
const RAW_PATH = path.resolve(PROJECT_ROOT, 'data/raw/gallery-cards.raw.json');
const EXTRA_PATH = path.resolve(PROJECT_ROOT, 'data/raw/gallery-extra-copies.json');
const OUT_CARDS = path.resolve(
  PROJECT_ROOT,
  'data/normalized/cards.normalized.json',
);
const OUT_REVIEW = path.resolve(PROJECT_ROOT, 'data/normalized/review-needed.json');

async function main(): Promise<void> {
  const rawBuf = await fs.readFile(RAW_PATH, 'utf8').catch(() => '[]');
  const scraped = JSON.parse(rawBuf) as RawGalleryCard[];
  console.log(`Loaded ${scraped.length} raw cards.`);

  const extra = await readExtraCopies();
  const { cards: raws, reviews: hiddenReviews } =
    Object.keys(extra).length > 0
      ? restoreHiddenCards(scraped, extra, await readKnownCards())
      : { cards: scraped, reviews: [] };
  for (const r of hiddenReviews) console.warn(r.message);

  const corrections = await loadCorrections();
  const { cards: normalized, reviews: correctionReviews } = applyCorrections(
    raws.map(normalizeCard),
    corrections,
  );
  console.log(
    `Applied ${corrections.length - correctionReviews.length}/${corrections.length} hand-checked corrections.`,
  );
  const errata = await loadAndPersistErrata();
  console.log(`Loaded ${errata.length} errata rows.`);

  const { cards, reviews: errataReviews } = matchErrata(normalized, errata);

  const gapReviews = collectGapReviews(cards);
  // Preserve ONLY the scraper's screenshot-backed entries — everything else
  // (errata + gap reviews) is fully regenerated on each normalize run so
  // stale entries from a previous scrape logic don't pile up.
  const scraperShotReviews = (await readExistingReviews()).filter(
    (e) => e.details && typeof e.details['screenshot'] === 'string',
  );

  const allReviews = mergeReviews([
    ...scraperShotReviews,
    ...hiddenReviews,
    ...gapReviews,
    ...correctionReviews,
    ...errataReviews,
  ]);

  await fs.mkdir(path.dirname(OUT_CARDS), { recursive: true });
  await fs.writeFile(OUT_CARDS, JSON.stringify(cards, null, 2), 'utf8');
  await fs.writeFile(OUT_REVIEW, JSON.stringify(allReviews, null, 2), 'utf8');

  const withErrata = cards.filter((c) => c.hasErrata).length;
  const withoutImage = cards.filter((c) => !c.imageUrl).length;
  const withoutCode = cards.filter((c) => !c.cardCode).length;

  console.log('');
  console.log(`Cards found: ${cards.length}`);
  console.log(`Cards with errata: ${withErrata}`);
  console.log(`Cards without image: ${withoutImage}`);
  console.log(`Cards without card_code: ${withoutCode}`);
  console.log(`Review needed: ${allReviews.length}`);
  console.log('');
  console.log(`Wrote ${path.relative(PROJECT_ROOT, OUT_CARDS)}`);
  console.log(`Wrote ${path.relative(PROJECT_ROOT, OUT_REVIEW)}`);
}

function collectGapReviews(cards: NormalizedCard[]): ReviewEntry[] {
  const entries: ReviewEntry[] = [];
  for (const c of cards) {
    if (!c.cardCode) {
      entries.push({
        reason: 'card-missing-card-code',
        message: `Card "${c.name}" has no card_code`,
        cardName: c.name,
      });
    }
    if (!c.imageUrl) {
      entries.push({
        reason: 'card-missing-image',
        message: `Card "${c.name}" has no image_url`,
        cardName: c.name,
        cardCode: c.cardCode,
      });
    }
    if (!c.cardType) {
      entries.push({
        reason: 'card-missing-card-type',
        message: `Card "${c.name}" has no card_type`,
        cardName: c.name,
        cardCode: c.cardCode,
      });
    }
    if (!c.cardSet) {
      entries.push({
        reason: 'card-missing-card-set',
        message: `Card "${c.name}" has no card_set`,
        cardName: c.name,
        cardCode: c.cardCode,
      });
    }
  }
  return entries;
}

/** Written by the scraper. Absent when the raw file comes from an older one. */
async function readExtraCopies(): Promise<Record<string, number>> {
  try {
    return JSON.parse(await fs.readFile(EXTRA_PATH, 'utf8')) as Record<string, number>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
}

async function readExistingReviews(): Promise<ReviewEntry[]> {
  try {
    const buf = await fs.readFile(OUT_REVIEW, 'utf8');
    const parsed = JSON.parse(buf) as ReviewEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Deduplicate by a stable signature so re-running the pipeline doesn't
 * balloon the review file.
 */
function mergeReviews(entries: ReviewEntry[]): ReviewEntry[] {
  const seen = new Set<string>();
  const out: ReviewEntry[] = [];
  for (const e of entries) {
    const key = JSON.stringify([e.reason, e.cardCode, e.cardName, e.errataCode, e.message]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
