/**
 * Turn the catalogue into the list of printings the gallery does not show,
 * each linked to its gallery card. Pure functions, no I/O.
 *
 * A promo keeps the number of the regular card, and the total after the slash
 * tells which set it comes from: "066/298" is Origins 66.
 */

import type {
  Catalog,
  CatalogProduct,
  GalleryCard,
  PromoCard,
  PromoCategory,
} from '../types/promo.js';

/** Catalogue groups that hold nothing but printings outside the gallery. */
const PROMO_GROUPS: Record<string, PromoCategory> = {
  PR: 'promo',
  OPP: 'organized-play',
  JDG: 'judge',
  RFTB: 'bundle',
  GRFT: 'bundle',
};

const PRIMARY_TYPES = [
  'Unit',
  'Spell',
  'Gear',
  'Legend',
  'Battlefield',
  'Rune',
];
const SUPERTYPES = ['Champion', 'Token'];
const FINISHES = ['Normal', 'Foil'];

export type PromoReview = { reason: string; productId?: number; name: string };

export type PromoResult = { promos: PromoCard[]; reviews: PromoReview[] };

/**
 * One key for the same number written in different ways:
 * "066a/298" and "ogn-066a-298" → "66a", "299*" and "ogn-299-star-298" → "299*".
 */
export function numberKey(value: string): string {
  let number = value.trim().toLowerCase();
  const code = /^[a-z]{3}-([a-z]*\d+[a-z]?)(-star)?(?:-\d+)?$/.exec(number);
  if (code) number = `${code[1]}${code[2] ? '*' : ''}`;
  number = number.split('/')[0]!.trim();
  return number.replace(/^([a-z]*)0+(?=\d)/, '$1');
}

function words(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** "Lux, Lady of Luminosity" and "Lady of Luminosity, Starter" agree. */
export function namesAgree(a: string, b: string): boolean {
  const small = new Set(['the', 'of', 'a', 'an', 'and', 'to', 'in']);
  const left = new Set(words(a).filter((w) => !small.has(w)));
  return words(b).some((w) => left.has(w));
}

/** Split "Bandle Tree (Metal) (Best Of)" into its name and its labels. */
export function splitName(raw: string): { name: string; variants: string[] } {
  const variants = [...raw.matchAll(/\(([^)]*)\)/g)]
    .map((m) => m[1]!.trim())
    // "(R04a)" repeats the number, it does not describe the printing
    .filter((label) => label !== '' && !/^[RT]\d+[a-z]?$/.test(label));
  const name = raw.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  return { name, variants };
}

function typeLabels(product: CatalogProduct): string[] {
  const given = (product.attributes['Card Type'] ?? '').split(/[;\s]+/);
  return [...PRIMARY_TYPES, ...SUPERTYPES].filter((t) => given.includes(t));
}

class Gallery {
  private readonly byNumber = new Map<string, GalleryCard>();
  private readonly byName = new Map<string, GalleryCard>();
  private readonly setOfTotal = new Map<string, string>();
  readonly sets = new Set<string>();

  constructor(cards: GalleryCard[]) {
    // regular printings first, so a name leads to the plain card
    const plain = (c: GalleryCard) =>
      /^[a-z]+-r?\d+(-\d+)?$/.test(c.cardCode ?? '') && c.rarity !== 'Showcase';
    const sorted = [...cards].sort(
      (a, b) =>
        Number(plain(b)) - Number(plain(a)) ||
        (a.cardCode ?? '').localeCompare(b.cardCode ?? ''),
    );
    for (const card of sorted) {
      if (!card.cardCode || !card.setCode) continue;
      this.sets.add(card.setCode);
      this.byNumber.set(`${card.setCode}|${numberKey(card.cardCode)}`, card);
      const total = /^[a-z]+-\d+-(\d+)$/.exec(card.cardCode)?.[1];
      if (total && !this.setOfTotal.has(total)) {
        this.setOfTotal.set(total, card.setCode);
      }
      const name = card.fullName ?? card.name;
      const keys = [name];
      // the gallery calls a legend by its title, the catalogue adds the champion
      if (card.cardType === 'Legend' && card.tags?.[0]) {
        keys.push(`${card.tags[0]} ${name}`);
      }
      for (const key of keys) {
        const id = `${card.cardType}|${words(key).join(' ')}`;
        if (!this.byName.has(id)) this.byName.set(id, card);
      }
    }
  }

  numbered(setCode: string, number: string): GalleryCard | undefined {
    return this.byNumber.get(`${setCode}|${number}`);
  }

  /** The card with that number, or the regular one behind "299*" or "7b". */
  printedAs(printed: string | null, groupSet: string | null): GalleryCard | null {
    if (!printed) return null;
    const total = printed.split('/')[1]?.trim() ?? '';
    const home = this.setOfTotal.get(total) ?? groupSet;
    if (!home) return null;
    const key = numberKey(printed);
    return (
      this.numbered(home, key) ??
      this.numbered(home, key.replace(/[a-z*]+$/, '')) ??
      null
    );
  }

  /** The gallery card a promo reprints: same number, else same name. */
  baseOf(
    name: string,
    type: string | undefined,
    printed: string | null,
    groupSet: string | null,
  ): GalleryCard | null {
    const card = this.printedAs(printed, groupSet);
    // the catalogue mistypes a number now and then: the name must agree
    if (card && namesAgree(this.saidName(card), name)) return card;
    return this.byName.get(`${type}|${words(name).join(' ')}`) ?? null;
  }

  /** "Ahri Nine-Tailed Fox": a legend's title alone never says who it is. */
  saidName(card: GalleryCard): string {
    const who = card.cardType === 'Legend' ? `${card.tags?.[0] ?? ''} ` : '';
    return `${who}${card.fullName ?? card.name}`;
  }
}

export function matchPromos(
  cards: GalleryCard[],
  catalog: Catalog,
): PromoResult {
  const gallery = new Gallery(cards);
  const promos: PromoCard[] = [];
  const reviews: PromoReview[] = [];
  const listed = new Set<string>();

  for (const group of [...catalog.groups].sort((a, b) => a.groupId - b.groupId)) {
    const setCode = group.abbreviation.toLowerCase();
    const isSet = gallery.sets.has(setCode);
    const category = PROMO_GROUPS[group.abbreviation] ?? (isSet ? 'unlisted' : null);
    // a box, a booster or a sleeve has neither number nor rarity
    const products = group.products
      .filter((p) => p.attributes['Number'] || p.attributes['Rarity'])
      .sort((a, b) => a.productId - b.productId);

    if (!category) {
      // an upcoming set, or a new kind of promo: a human decides
      if (products.length > 0) {
        reviews.push({
          reason: 'unknown-group',
          name: `${group.name} (${group.abbreviation}), ${products.length} cards`,
        });
      }
      continue;
    }

    for (const product of products) {
      const { name, variants } = splitName(product.name);
      const printed = product.attributes['Number']?.trim() || null;
      const labels = typeLabels(product);

      if (isSet && printed && !variants.includes('Oversized')) {
        const card = gallery.numbered(setCode, numberKey(printed));
        if (card?.cardCode && !listed.has(card.cardCode)) {
          listed.add(card.cardCode);
          if (!namesAgree(gallery.saidName(card), name)) {
            reviews.push({
              reason: 'same-number-other-name',
              productId: product.productId,
              name: `${product.name} ${printed} / ${card.cardCode} ${gallery.saidName(card)}`,
            });
          }
          continue; // the gallery has it
        }
      }

      const listedAs = gallery.printedAs(printed, isSet ? setCode : null);
      if (listedAs && !namesAgree(gallery.saidName(listedAs), name)) {
        reviews.push({
          reason: 'same-number-other-name',
          productId: product.productId,
          name: `${product.name} ${printed} / ${listedAs.cardCode} ${gallery.saidName(listedAs)}`,
        });
      }
      const base = gallery.baseOf(name, labels[0], printed, isSet ? setCode : null);
      if (!base && !labels.includes('Token')) {
        reviews.push({
          reason: 'no-base-card',
          productId: product.productId,
          name: product.name,
        });
      }
      const cardTypeLabels = base?.cardTypeLabels ?? labels;
      promos.push({
        promoCode: `tcg-${product.productId}`,
        tcgplayerId: product.productId,
        name,
        category,
        series: group.name,
        seriesCode: group.abbreviation,
        cardNumber: printed,
        variants,
        rarity: product.attributes['Rarity'] ?? null,
        cardType: base?.cardType ?? cardTypeLabels[0] ?? null,
        cardTypeLabels,
        finishes: FINISHES.filter((f) => product.finishes.includes(f)),
        baseCardCode: base?.cardCode ?? null,
        sourceUrl: `https://www.tcgplayer.com/product/${product.productId}`,
      });
    }
  }
  return { promos, reviews };
}

/** Problems that must stop a publication. */
export function validatePromos(
  promos: PromoCard[],
  cards: GalleryCard[],
  previousCount: number,
): string[] {
  const problems: string[] = [];
  const codes = new Set(cards.map((c) => c.cardCode));
  const seen = new Set<string>();
  for (const p of promos) {
    if (seen.has(p.promoCode)) problems.push(`duplicate ${p.promoCode}`);
    seen.add(p.promoCode);
    if (!p.name) problems.push(`${p.promoCode} has no name`);
    if (p.baseCardCode && !codes.has(p.baseCardCode)) {
      problems.push(`${p.promoCode} points to unknown card ${p.baseCardCode}`);
    }
  }
  if (promos.length === 0) problems.push('no promo at all');
  // printings do not get un-printed: a big drop means a truncated download
  if (promos.length < previousCount * 0.9) {
    problems.push(`only ${promos.length} promos, there were ${previousCount}`);
  }
  return problems;
}

export type PromoChanges = {
  counts: { total: number; new: number; changed: number; missing: number };
  new: Array<{ promoCode: string; name: string }>;
  changed: Array<{ promoCode: string; name: string; keys: string[] }>;
  missing: Array<{ promoCode: string; name: string }>;
};

export function diffPromos(before: PromoCard[], after: PromoCard[]): PromoChanges {
  const old = new Map(before.map((p) => [p.promoCode, p]));
  const now = new Set(after.map((p) => p.promoCode));
  const label = (p: PromoCard) => ({
    promoCode: p.promoCode,
    name: [p.name, ...p.variants].join(', '),
  });
  const added = after.filter((p) => !old.has(p.promoCode)).map(label);
  const missing = before.filter((p) => !now.has(p.promoCode)).map(label);
  const changed = after.flatMap((p) => {
    const was = old.get(p.promoCode);
    if (!was) return [];
    const keys = (Object.keys(p) as Array<keyof PromoCard>).filter(
      (k) => JSON.stringify(p[k]) !== JSON.stringify(was[k]),
    );
    return keys.length > 0 ? [{ ...label(p), keys }] : [];
  });
  return {
    counts: {
      total: after.length,
      new: added.length,
      changed: changed.length,
      missing: missing.length,
    },
    new: added,
    changed,
    missing,
  };
}
