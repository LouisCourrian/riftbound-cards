/**
 * A single row of the human-maintained errata CSV
 * (`data/manual/card_errata.csv`).
 *
 * Only `cardName` and `corrected` are strictly required. Everything else
 * helps `match-errata` locate the right card without ambiguity.
 */
export type CardErrata = {
  /** Optional stable identifier for the errata entry. */
  errataCode?: string;

  cardName: string;
  setCode?: string;
  cardSet?: string;
  cardNumber?: string;

  /** The original text on the printed card, when available. */
  original?: string | null;
  /** The corrected wording. Mandatory — an empty value must fail validation. */
  corrected: string;
  effectiveDate?: string | null;
  sourceUrl?: string | null;
};

/**
 * Reason a card or an errata entry ended up in
 * `data/normalized/review-needed.json`.
 */
export type ReviewReason =
  | 'errata-no-card-match'
  | 'errata-multiple-card-matches'
  | 'card-multiple-errata-matches'
  | 'errata-original-mismatch'
  | 'correction-not-applied'
  | 'card-missing-card-code'
  | 'card-missing-image'
  | 'card-missing-card-type'
  | 'card-missing-card-set'
  | 'card-restored'
  | 'card-hidden-by-duplicate';

export type ReviewEntry = {
  reason: ReviewReason;
  message: string;
  cardName?: string;
  cardCode?: string;
  cardSet?: string;
  cardNumber?: string;
  errataCode?: string;
  details?: Record<string, unknown>;
};
