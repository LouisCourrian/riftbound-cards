/**
 * Read every card ever seen back from SQLite, in the shape of a scrape.
 */

import { getPrisma } from './client.js';
import type { RawGalleryCard } from '../types/card.js';

export async function readKnownCards(): Promise<RawGalleryCard[]> {
  const prisma = getPrisma();
  try {
    const rows = await prisma.card.findMany();
    const list = (v: string | null) =>
      v ? (JSON.parse(v) as string[]) : undefined;
    return rows.map((row) => ({
      sourceCardId: row.sourceCardId ?? undefined,
      cardCode: row.cardCode ?? undefined,
      name: row.name,
      subtitle: row.subtitle ?? undefined,
      fullName: row.fullName ?? undefined,
      setCode: row.setCode ?? undefined,
      cardSet: row.cardSet ?? undefined,
      cardNumber: row.cardNumber ?? undefined,
      rarity: row.rarity ?? undefined,
      domain: row.domain ?? undefined,
      domains: list(row.domains),
      cardType: row.cardType ?? undefined,
      cardTypeLabels: list(row.cardTypeLabels),
      tags: list(row.tags),
      energy: row.energy,
      power: row.power,
      might: row.might,
      abilityOriginal: row.abilityOriginal,
      artist: row.artist,
      imageUrl: row.imageUrl,
      sourceUrl: row.sourceUrl ?? undefined,
      scrapedAt: (row.scrapedAt ?? row.updatedAt).toISOString(),
    }));
  } finally {
    await prisma.$disconnect();
  }
}
