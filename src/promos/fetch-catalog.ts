/**
 * Download the Riftbound part of TCGplayer's product catalogue through
 * TCGCSV (https://tcgcsv.com), an open daily mirror, into
 * `data/raw/promo-catalog.raw.json`.
 *
 * About thirty requests a run. TCGCSV asks for at most one sync per 24 hours,
 * which is what the daily workflow does.
 *
 * Only facts are kept: names, numbers, types, finishes. Prices are read for
 * the finishes that exist and then dropped, and product photos are neither
 * downloaded nor linked.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Catalog, CatalogGroup } from '../types/promo.js';

const PROJECT_ROOT = process.cwd();
const OUT = path.resolve(PROJECT_ROOT, 'data/raw/promo-catalog.raw.json');

/** 89 is Riftbound's category in the catalogue. */
const BASE = 'https://tcgcsv.com/tcgplayer/89';
const HEADERS = { 'User-Agent': 'card-database-sync/1.0' };
const ATTEMPTS = 4;

const Group = z.object({
  groupId: z.number(),
  name: z.string(),
  abbreviation: z.string(),
});
const Product = z.object({
  productId: z.number(),
  name: z.string(),
  extendedData: z.array(z.object({ name: z.string(), value: z.string() })),
});
const Price = z.object({ productId: z.number(), subTypeName: z.string() });

async function fetchResults<T extends z.ZodTypeAny>(
  url: string,
  row: T,
): Promise<z.infer<T>[]> {
  let problem: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        headers: HEADERS,
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return z.object({ results: z.array(row) }).parse(await res.json()).results;
    } catch (err) {
      problem = err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw new Error(`${url} failed ${ATTEMPTS} times: ${String(problem)}`);
}

async function main(): Promise<void> {
  const groups: CatalogGroup[] = [];
  for (const group of await fetchResults(`${BASE}/groups`, Group)) {
    const url = `${BASE}/${group.groupId}`;
    const [products, prices] = await Promise.all([
      fetchResults(`${url}/products`, Product),
      fetchResults(`${url}/prices`, Price),
    ]);
    const finishes = new Map<number, Set<string>>();
    for (const p of prices) {
      const held = finishes.get(p.productId) ?? new Set();
      finishes.set(p.productId, held.add(p.subTypeName));
    }
    groups.push({
      ...group,
      products: products.map((p) => ({
        productId: p.productId,
        name: p.name,
        attributes: Object.fromEntries(
          p.extendedData
            .filter((e) => ['Number', 'Rarity', 'Card Type'].includes(e.name))
            .map((e) => [e.name, e.value]),
        ),
        finishes: [...(finishes.get(p.productId) ?? [])],
      })),
    });
  }

  const catalog: Catalog = { fetchedAt: new Date().toISOString(), groups };
  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(OUT, JSON.stringify(catalog, null, 2), 'utf8');
  const count = groups.reduce((n, g) => n + g.products.length, 0);
  console.log(`Downloaded ${count} products in ${groups.length} groups.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
