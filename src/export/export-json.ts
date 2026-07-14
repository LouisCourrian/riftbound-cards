/**
 * Export normalized cards as JSON. Arrays stay arrays (unlike the SQLite
 * representation, where they are JSON strings), which is the whole point
 * of the export layer.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { NormalizedCard } from '../types/card.js';

const PROJECT_ROOT = process.cwd();
const CARDS_IN = path.resolve(
  PROJECT_ROOT,
  'data/normalized/cards.normalized.json',
);
const CARDS_OUT = path.resolve(PROJECT_ROOT, 'data/exports/cards.json');

async function main(): Promise<void> {
  const buf = await fs.readFile(CARDS_IN, 'utf8');
  const cards = JSON.parse(buf) as NormalizedCard[];

  await fs.mkdir(path.dirname(CARDS_OUT), { recursive: true });
  await fs.writeFile(CARDS_OUT, JSON.stringify(cards, null, 2), 'utf8');
  console.log(
    `Exported ${cards.length} cards → ${path.relative(PROJECT_ROOT, CARDS_OUT)}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
