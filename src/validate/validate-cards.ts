/**
 * Step 8 — sanity-check the normalized dataset.
 *
 * Checks (from spec §8):
 *   - name is required
 *   - card_type is required
 *   - card_type_labels must contain card_type
 *   - domains is non-empty and domain equals domains[0]
 *   - at least one card in the corpus is multi-domain (guards against the
 *     scraper truncating the frame's domain symbols to the first one)
 *   - energy is a number or null
 *   - might is a number or null
 *   - ability_effective must equal corrected ?? original
 *   - no duplicate card_code among present values
 *   - no suspiciously duplicated image_url (same URL used for many cards)
 *
 * Writes a JSON report to `data/normalized/validation-report.json` and
 * exits non-zero if any failure is found.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { NormalizedCard } from '../types/card.js';

const PROJECT_ROOT = process.cwd();
const CARDS_PATH = path.resolve(
  PROJECT_ROOT,
  'data/normalized/cards.normalized.json',
);
const REPORT_PATH = path.resolve(
  PROJECT_ROOT,
  'data/normalized/validation-report.json',
);

type Issue = {
  rule: string;
  message: string;
  cardCode?: string;
  cardName?: string;
  details?: Record<string, unknown>;
};

async function main(): Promise<void> {
  const buf = await fs.readFile(CARDS_PATH, 'utf8');
  const cards = JSON.parse(buf) as NormalizedCard[];

  const issues: Issue[] = [];

  for (const c of cards) {
    if (!c.name || c.name.trim() === '') {
      issues.push({
        rule: 'name-required',
        message: 'name is missing',
        cardCode: c.cardCode,
      });
    }
    if (!c.cardType || c.cardType.trim() === '') {
      issues.push({
        rule: 'card-type-required',
        message: 'card_type is missing',
        cardCode: c.cardCode,
        cardName: c.name,
      });
    }
    if (
      c.cardType &&
      c.cardTypeLabels &&
      !c.cardTypeLabels.includes(c.cardType)
    ) {
      issues.push({
        rule: 'card-type-in-labels',
        message: `card_type "${c.cardType}" is not part of card_type_labels`,
        cardCode: c.cardCode,
        cardName: c.name,
        details: { cardType: c.cardType, cardTypeLabels: c.cardTypeLabels },
      });
    }
    if (c.domain && (!c.domains || c.domains.length === 0)) {
      issues.push({
        rule: 'domains-required',
        message: `card has domain "${c.domain}" but an empty domains list`,
        cardCode: c.cardCode,
        cardName: c.name,
      });
    }
    if (c.domains && c.domains.length > 0 && c.domain !== c.domains[0]) {
      issues.push({
        rule: 'domain-is-first-of-domains',
        message: `domain "${c.domain}" is not the first entry of domains`,
        cardCode: c.cardCode,
        cardName: c.name,
        details: { domain: c.domain, domains: c.domains },
      });
    }
    if (c.energy !== null && c.energy !== undefined && typeof c.energy !== 'number') {
      issues.push({
        rule: 'energy-type',
        message: 'energy is neither a number nor null',
        cardCode: c.cardCode,
        cardName: c.name,
        details: { energy: c.energy },
      });
    }
    if (c.might !== null && c.might !== undefined && typeof c.might !== 'number') {
      issues.push({
        rule: 'might-type',
        message: 'might is neither a number nor null',
        cardCode: c.cardCode,
        cardName: c.name,
        details: { might: c.might },
      });
    }
    const expected = c.abilityCorrected ?? c.abilityOriginal ?? null;
    if ((c.abilityEffective ?? null) !== expected) {
      issues.push({
        rule: 'ability-effective-formula',
        message: 'ability_effective must equal ability_corrected ?? ability_original',
        cardCode: c.cardCode,
        cardName: c.name,
        details: {
          abilityEffective: c.abilityEffective,
          abilityCorrected: c.abilityCorrected,
          abilityOriginal: c.abilityOriginal,
        },
      });
    }
  }

  // Riftbound prints multi-domain cards (legends are usually bi-domain). If
  // the whole corpus is mono-domain the scraper is reading only the first
  // symbol of the frame again — the exact regression this rule guards.
  const multiDomain = cards.filter((c) => (c.domains?.length ?? 0) > 1);
  if (cards.length > 0 && multiDomain.length === 0) {
    issues.push({
      rule: 'no-multi-domain-cards',
      message:
        'no card in the corpus has more than one domain — the gallery scrape ' +
        'is likely truncating the frame\'s domain symbols',
      details: { cardsChecked: cards.length },
    });
  }

  // Duplicate card_code.
  const codeCounts = new Map<string, NormalizedCard[]>();
  for (const c of cards) {
    if (!c.cardCode) continue;
    const arr = codeCounts.get(c.cardCode) ?? [];
    arr.push(c);
    codeCounts.set(c.cardCode, arr);
  }
  for (const [code, arr] of codeCounts) {
    if (arr.length > 1) {
      issues.push({
        rule: 'duplicate-card-code',
        message: `card_code "${code}" appears on ${arr.length} cards`,
        details: { cards: arr.map((c) => c.name) },
      });
    }
  }

  // Suspiciously duplicated image_url — same URL used by ≥ 3 cards typically
  // means we captured a placeholder or a shared fallback rather than the
  // per-card artwork.
  const imgCounts = new Map<string, NormalizedCard[]>();
  for (const c of cards) {
    if (!c.imageUrl) continue;
    const arr = imgCounts.get(c.imageUrl) ?? [];
    arr.push(c);
    imgCounts.set(c.imageUrl, arr);
  }
  for (const [url, arr] of imgCounts) {
    if (arr.length >= 3) {
      issues.push({
        rule: 'suspicious-duplicate-image-url',
        message: `image_url used by ${arr.length} cards`,
        details: {
          url,
          cards: arr.slice(0, 5).map((c) => ({ code: c.cardCode, name: c.name })),
        },
      });
    }
  }

  const report = {
    scannedAt: new Date().toISOString(),
    cardsChecked: cards.length,
    issueCount: issues.length,
    issues,
  };

  await fs.mkdir(path.dirname(REPORT_PATH), { recursive: true });
  await fs.writeFile(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

  console.log(`Checked ${cards.length} cards — ${issues.length} issue(s).`);
  console.log(`Report: ${path.relative(PROJECT_ROOT, REPORT_PATH)}`);

  if (issues.length > 0) {
    const byRule = new Map<string, number>();
    for (const i of issues) byRule.set(i.rule, (byRule.get(i.rule) ?? 0) + 1);
    for (const [rule, count] of byRule) console.log(`  - ${rule}: ${count}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
