/**
 * Types for printings the official Card Gallery does not list: event and
 * judge promos, bundle cards, oversized cards, double-sided tokens…
 *
 *   catalogue download → matched promo → promos.json / promos.csv
 *
 * They live beside `cards.json`, never inside it: `cards.json` stays an exact
 * mirror of the gallery.
 */

import type { NormalizedCard } from './card.js';

/**
 * What the matcher needs from a gallery card. Read from the SQLite database,
 * which keeps every card ever seen: a card the daily scrape misses must not
 * turn into a "printing the gallery does not show".
 */
export type GalleryCard = Pick<
  NormalizedCard,
  | 'cardCode'
  | 'setCode'
  | 'name'
  | 'fullName'
  | 'rarity'
  | 'cardType'
  | 'cardTypeLabels'
  | 'tags'
>;

/** One product of the catalogue, reduced to the fields the matcher reads. */
export type CatalogProduct = {
  productId: number;
  name: string;
  /** `extendedData`, flattened: `{ Number: "066/298", Rarity: "Promo", … }`. */
  attributes: Record<string, string>;
  /** Printings the catalogue sells: "Normal", "Foil" or both. */
  finishes: string[];
};

export type CatalogGroup = {
  groupId: number;
  name: string;
  /** "OGN" for a set, "OPP" for organized-play promos… */
  abbreviation: string;
  products: CatalogProduct[];
};

export type Catalog = {
  /** ISO-8601 timestamp of the download. */
  fetchedAt: string;
  groups: CatalogGroup[];
};

export type PromoCategory =
  | 'promo'
  | 'organized-play'
  | 'judge'
  | 'bundle'
  /** In a regular set, but absent from the gallery (signed, oversized, token). */
  | 'unlisted';

export type PromoCard = {
  /** Stable identifier: `tcg-<tcgplayerId>`. */
  promoCode: string;
  tcgplayerId: number;
  /** Name without its variant labels, e.g. "Ahri, Alluring". */
  name: string;
  category: PromoCategory;
  /** Catalogue group the printing belongs to. */
  series: string;
  seriesCode: string;
  /** Number as printed ("066/298"). Null on a few tokens. */
  cardNumber: string | null;
  /** What tells this printing apart, e.g. ["Metal", "Prize Wall"]. */
  variants: string[];
  rarity: string | null;
  cardType: string | null;
  cardTypeLabels: string[];
  /** Subset of ["Normal", "Foil"]; empty when the catalogue does not say. */
  finishes: string[];
  /**
   * `cardCode` of the matching gallery card: rules text, cost, domains
   * and official artwork are read there. Null when the gallery has none.
   */
  baseCardCode: string | null;
  sourceUrl: string;
};
