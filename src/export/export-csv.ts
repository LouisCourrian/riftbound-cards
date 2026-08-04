/**
 * Export normalized cards and errata as CSV.
 *
 * CSV cannot represent nested structures, so array fields are serialized as
 * JSON strings (e.g. `["Unit","Champion"]`). Numeric fields are printed as
 * plain numbers when present; nulls become empty cells.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { stringify } from 'csv-stringify/sync';
import type { NormalizedCard } from '../types/card.js';
import type { CardErrata } from '../types/errata.js';

const PROJECT_ROOT = process.cwd();
const CARDS_IN = path.resolve(
  PROJECT_ROOT,
  'data/normalized/cards.normalized.json',
);
const ERRATA_IN = path.resolve(
  PROJECT_ROOT,
  'data/normalized/card_errata.normalized.json',
);
const CARDS_OUT = path.resolve(PROJECT_ROOT, 'data/exports/cards.csv');
const ERRATA_OUT = path.resolve(PROJECT_ROOT, 'data/exports/card_errata.csv');

function json(v: unknown[] | undefined | null): string {
  if (!v || v.length === 0) return '';
  return JSON.stringify(v);
}
function s(v: string | null | undefined): string {
  return v ?? '';
}
function n(v: number | null | undefined): string {
  return v === null || v === undefined ? '' : String(v);
}
function b(v: boolean | undefined): string {
  return v ? 'true' : 'false';
}

async function main(): Promise<void> {
  const cardsBuf = await fs.readFile(CARDS_IN, 'utf8');
  const cards = JSON.parse(cardsBuf) as NormalizedCard[];

  const cardRows = cards.map((c) => ({
    card_code: s(c.cardCode),
    name: s(c.name),
    subtitle: s(c.subtitle),
    full_name: s(c.fullName),
    set_code: s(c.setCode),
    card_set: s(c.cardSet),
    card_number: s(c.cardNumber),
    rarity: s(c.rarity),
    domain: s(c.domain),
    domains: json(c.domains),
    card_type: s(c.cardType),
    card_type_labels: json(c.cardTypeLabels),
    tags: json(c.tags),
    energy: n(c.energy),
    power: n(c.power),
    might: n(c.might),
    ability_original: s(c.abilityOriginal),
    ability_corrected: s(c.abilityCorrected),
    ability_effective: s(c.abilityEffective),
    has_errata: b(c.hasErrata),
    matched_errata_code: s(c.matchedErrataCode),
    artist: s(c.artist),
    image_url: s(c.imageUrl),
    source_url: s(c.sourceUrl),
    scraped_at: s(c.scrapedAt),
  }));

  await fs.mkdir(path.dirname(CARDS_OUT), { recursive: true });
  await fs.writeFile(
    CARDS_OUT,
    stringify(cardRows, { header: true }),
    'utf8',
  );
  console.log(
    `Exported ${cards.length} cards → ${path.relative(PROJECT_ROOT, CARDS_OUT)}`,
  );

  let errata: CardErrata[] = [];
  try {
    const buf = await fs.readFile(ERRATA_IN, 'utf8');
    errata = JSON.parse(buf) as CardErrata[];
  } catch {
    errata = [];
  }
  const errataRows = errata.map((e) => ({
    errata_code: s(e.errataCode),
    card_name: s(e.cardName),
    set_code: s(e.setCode),
    card_set: s(e.cardSet),
    card_number: s(e.cardNumber),
    original: s(e.original),
    corrected: s(e.corrected),
    effective_date: s(e.effectiveDate),
    source_url: s(e.sourceUrl),
  }));
  await fs.writeFile(
    ERRATA_OUT,
    stringify(errataRows, { header: true }),
    'utf8',
  );
  console.log(
    `Exported ${errata.length} errata → ${path.relative(PROJECT_ROOT, ERRATA_OUT)}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
