/**
 * Types for cards flowing through the pipeline:
 *   raw gallery scrape → normalized card → SQLite row.
 *
 * The names mirror the labels shown in the Card Gallery modal
 * (Energy, Power, Might, Domain, Card Type, Tags, Ability, Rarity,
 * Artist, Card Set). Do not translate or invent values.
 */

/**
 * A card exactly as scraped from the Card Gallery — no normalization applied.
 * Optional fields are missing when the modal did not render them or the
 * scraper could not parse them.
 */
export type RawGalleryCard = {
  /** Internal id from the gallery frontend, when discoverable. */
  sourceCardId?: string;
  /** Human-readable printed code (e.g. "OGN-042"). */
  cardCode?: string;

  name: string;
  subtitle?: string;
  fullName?: string;

  setCode?: string;
  cardSet?: string;
  cardNumber?: string;
  rarity?: string;

  /**
   * Primary domain — first entry of `domains`. Kept as a plain string so
   * existing consumers that read a single domain keep working.
   */
  domain?: string;
  /**
   * Every domain symbol printed in the card frame's upper-left corner
   * (Core Rules §103.1.b.2 — a card can carry more than one). Legends are
   * typically bi-domain, e.g. ["Fury","Chaos"].
   */
  domains?: string[];
  /** Primary card type — first entry of cardTypeLabels. */
  cardType?: string;
  /** Every label shown under "Card Type" (e.g. ["Unit","Champion"]). */
  cardTypeLabels?: string[];
  tags?: string[];

  energy?: number | null;
  /**
   * Power cost. The rune colour required to pay Power always equals the
   * card's `domain` (Riftbound rule), so no separate "power domain" field
   * is scraped.
   */
  power?: number | null;

  might?: number | null;

  /** Raw ability text. `[NO TEXT]` in the UI must become null. */
  abilityOriginal?: string | null;

  artist?: string | null;
  imageUrl?: string | null;
  sourceUrl?: string;

  /** ISO-8601 timestamp of the scrape. */
  scrapedAt: string;
};

/**
 * A card after normalization + errata matching.
 *
 * ability_effective must follow: `abilityCorrected ?? abilityOriginal`.
 * hasErrata is true iff an errata correction was applied.
 */
export type NormalizedCard = RawGalleryCard & {
  abilityCorrected?: string | null;
  abilityEffective?: string | null;
  hasErrata: boolean;
  matchedErrataCode?: string | null;
};
