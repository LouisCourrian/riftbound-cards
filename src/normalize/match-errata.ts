/**
 * Match manual errata entries to normalized cards.
 *
 * Matching priority (spec §6):
 *   1. card_set + card_number
 *   2. set_code + card_number
 *   3. card_code (if the errata carries one via `errata_code` matching a
 *      known code — we treat `errata_code` as an optional cardCode hint too)
 *   4. card_set + normalized name
 *   5. normalized name alone, only if that name is unique across the cards
 *
 * When we apply an errata to a card:
 *   abilityCorrected = errata.corrected
 *   abilityEffective = abilityCorrected ?? abilityOriginal
 *   hasErrata        = Boolean(abilityCorrected)
 *
 * Every unresolved / ambiguous case is reported in `review-needed.json`.
 */

import type { NormalizedCard } from '../types/card.js';
import type { CardErrata, ReviewEntry } from '../types/errata.js';
import { normalizeName } from './normalize-card.js';

export type MatchResult = {
  cards: NormalizedCard[];
  reviews: ReviewEntry[];
};

type Index = {
  bySetAndNumber: Map<string, NormalizedCard[]>;
  bySetCodeAndNumber: Map<string, NormalizedCard[]>;
  byCardCode: Map<string, NormalizedCard[]>;
  bySetAndName: Map<string, NormalizedCard[]>;
  byName: Map<string, NormalizedCard[]>;
};

function buildIndex(cards: NormalizedCard[]): Index {
  const bySetAndNumber = new Map<string, NormalizedCard[]>();
  const bySetCodeAndNumber = new Map<string, NormalizedCard[]>();
  const byCardCode = new Map<string, NormalizedCard[]>();
  const bySetAndName = new Map<string, NormalizedCard[]>();
  const byName = new Map<string, NormalizedCard[]>();

  const push = <K>(map: Map<K, NormalizedCard[]>, key: K, card: NormalizedCard): void => {
    const arr = map.get(key);
    if (arr) arr.push(card);
    else map.set(key, [card]);
  };

  for (const c of cards) {
    if (c.cardSet && c.cardNumber) push(bySetAndNumber, `${c.cardSet}#${c.cardNumber}`, c);
    if (c.setCode && c.cardNumber)
      push(bySetCodeAndNumber, `${c.setCode}#${c.cardNumber}`, c);
    if (c.cardCode) push(byCardCode, c.cardCode, c);
    // Index each card under BOTH `name` (short form: "Sona") and `fullName`
    // ("Sona, Harmonious"). Some errata pages use one and some the other;
    // dedup by identity so we don't double-index when the two are equal.
    const nameKeys = new Set<string>();
    if (c.name) nameKeys.add(normalizeName(c.name));
    if (c.fullName) nameKeys.add(normalizeName(c.fullName));
    for (const n of nameKeys) {
      push(byName, n, c);
      if (c.cardSet) push(bySetAndName, `${c.cardSet}#${n}`, c);
    }
  }

  return { bySetAndNumber, bySetCodeAndNumber, byCardCode, bySetAndName, byName };
}

type Candidate = {
  cards: NormalizedCard[];
  strategy: string;
};

function tryMatch(errata: CardErrata, index: Index): Candidate | null {
  if (errata.cardSet && errata.cardNumber) {
    const arr = index.bySetAndNumber.get(`${errata.cardSet}#${errata.cardNumber}`);
    if (arr && arr.length > 0) return { cards: arr, strategy: 'card_set+card_number' };
  }
  if (errata.setCode && errata.cardNumber) {
    const arr = index.bySetCodeAndNumber.get(`${errata.setCode}#${errata.cardNumber}`);
    if (arr && arr.length > 0) return { cards: arr, strategy: 'set_code+card_number' };
  }
  if (errata.errataCode) {
    const arr = index.byCardCode.get(errata.errataCode);
    if (arr && arr.length > 0) return { cards: arr, strategy: 'card_code' };
  }
  const nName = normalizeName(errata.cardName);
  if (errata.cardSet && nName) {
    const arr = index.bySetAndName.get(`${errata.cardSet}#${nName}`);
    if (arr && arr.length > 0) return { cards: arr, strategy: 'card_set+name' };
  }
  if (nName) {
    const arr = index.byName.get(nName);
    if (arr && arr.length === 1) return { cards: arr, strategy: 'name (unique)' };
    if (arr && arr.length > 1) return { cards: arr, strategy: 'name (ambiguous)' };
  }
  return null;
}

/**
 * Apply every errata onto the matching normalized card. Non-mutating: returns
 * a new array. Ambiguity, duplicate errata, or the original text disagreeing
 * with what we scraped all end up in `review-needed.json`.
 */
export function matchErrata(
  inputCards: NormalizedCard[],
  errata: CardErrata[],
): MatchResult {
  const cards = inputCards.map((c) => ({ ...c }));
  const reviews: ReviewEntry[] = [];
  const index = buildIndex(cards);

  // Track how many errata target each card so we can flag doubles.
  const appliedByCardKey = new Map<NormalizedCard, CardErrata[]>();

  for (const err of errata) {
    const cand = tryMatch(err, index);

    if (!cand) {
      reviews.push({
        reason: 'errata-no-card-match',
        message: `No matching card for errata "${err.cardName}"`,
        cardName: err.cardName,
        cardCode: err.errataCode,
        cardSet: err.cardSet,
        cardNumber: err.cardNumber,
        errataCode: err.errataCode,
      });
      continue;
    }

    // Multiple candidates — when they all share the same (name, cardSet) they
    // are reprints/variants of the same card (regular, star, alt-art) and
    // should all receive the errata. Only flag as a hard review when the
    // candidates aren't obviously the same card.
    const targets: NormalizedCard[] = [];
    if (cand.cards.length > 1) {
      const sig = (c: NormalizedCard) =>
        `${normalizeName(c.name)}|${(c.cardSet ?? '').toLowerCase()}`;
      const first = cand.cards[0]!;
      const allSame = cand.cards.every((c) => sig(c) === sig(first));
      if (allSame) {
        reviews.push({
          reason: 'errata-multiple-card-matches',
          message:
            `Errata "${err.cardName}" applied to ${cand.cards.length} variants ` +
            `(same name + set) via ${cand.strategy}`,
          cardName: err.cardName,
          cardSet: err.cardSet,
          cardNumber: err.cardNumber,
          errataCode: err.errataCode,
          details: {
            strategy: cand.strategy,
            variantOf: `${first.name} (${first.cardSet ?? '?'})`,
            candidates: cand.cards.map((c) => ({
              cardCode: c.cardCode,
              name: c.name,
              cardSet: c.cardSet,
            })),
          },
        });
        targets.push(...cand.cards);
      } else {
        reviews.push({
          reason: 'errata-multiple-card-matches',
          message: `Errata "${err.cardName}" matched ${cand.cards.length} cards via ${cand.strategy} — not applied`,
          cardName: err.cardName,
          cardSet: err.cardSet,
          cardNumber: err.cardNumber,
          errataCode: err.errataCode,
          details: {
            strategy: cand.strategy,
            candidates: cand.cards.map((c) => ({
              cardCode: c.cardCode,
              name: c.name,
              cardSet: c.cardSet,
            })),
          },
        });
        continue;
      }
    } else {
      targets.push(cand.cards[0]!);
    }
    const target = targets[0]!;

    // Flag when the CSV's `original` disagrees with what we scraped — but
    // downgrade to info when the scraped text already matches the errata's
    // `corrected`: the Card Gallery has already applied the errata client-
    // side, so seeing "corrected" as our scraped baseline is expected.
    if (
      err.original &&
      target.abilityOriginal &&
      normalizeName(err.original) !== normalizeName(target.abilityOriginal)
    ) {
      const alreadyAppliedBySite =
        normalizeName(err.corrected) === normalizeName(target.abilityOriginal);
      if (!alreadyAppliedBySite) {
        reviews.push({
          reason: 'errata-original-mismatch',
          message: `Errata original text differs from scraped ability`,
          cardName: err.cardName,
          cardCode: target.cardCode,
          cardSet: target.cardSet,
          cardNumber: target.cardNumber,
          errataCode: err.errataCode,
          details: {
            errataOriginal: err.original,
            scrapedAbility: target.abilityOriginal,
          },
        });
      }
    }

    for (const t of targets) {
      t.abilityCorrected = err.corrected;
      t.abilityEffective = err.corrected ?? t.abilityOriginal ?? null;
      t.hasErrata = Boolean(err.corrected);
      t.matchedErrataCode = err.errataCode ?? null;

      const prev = appliedByCardKey.get(t) ?? [];
      prev.push(err);
      appliedByCardKey.set(t, prev);
    }
  }

  for (const [card, errs] of appliedByCardKey) {
    if (errs.length > 1) {
      reviews.push({
        reason: 'card-multiple-errata-matches',
        message: `${errs.length} errata entries applied to a single card — the last one wins`,
        cardName: card.name,
        cardCode: card.cardCode,
        cardSet: card.cardSet,
        cardNumber: card.cardNumber,
        details: {
          errataCodes: errs.map((e) => e.errataCode ?? '<unnamed>'),
        },
      });
    }
  }

  return { cards, reviews };
}
