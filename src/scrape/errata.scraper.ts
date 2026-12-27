/**
 * Discover and scrape the official errata pages published under
 * `playriftbound.com/en-us/rules-hub/`.
 *
 * Three page layouts observed (as of 2026-07):
 *   Origins       — card names in <h2>, markers in <h5>
 *   Spiritforged  — card names in <h1>, markers in <h5>, section headers
 *                   (e.g. "Origins Cards", "Spiritforged Cards") also in <h1>
 *   Unleashed     — card names in <h2>, markers in <p>, section headers in <h1>
 *
 * The parser tolerates all three by walking the article body once, treating
 * any H1/H2/H3 as a *candidate* card name and switching to "section header"
 * mode when its text ends with " Cards". Markers ([NEW TEXT] / [OLD TEXT])
 * are matched on element text regardless of tag.
 *
 * Set-name recognition is auto-extended from the last gallery scrape
 * (`data/raw/gallery-cards.raw.json`) so a newly-released set is picked up
 * without any code change.
 *
 * Output:
 *   data/raw/errata.raw.json — flat array of CardErrata rows,
 *   with `errataCode` populated as `<setLower>-<slug(cardName)>` for stable
 *   dedup + auditability.
 */

import { chromium, type Page } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CardErrata } from '../types/errata.js';

const HUB_URL =
  process.env.RULES_HUB_URL ?? 'https://playriftbound.com/en-us/rules-hub/';

const PROJECT_ROOT = process.cwd();
const OUT_PATH = path.resolve(PROJECT_ROOT, 'data/raw/errata.raw.json');
const GALLERY_RAW_PATH = path.resolve(
  PROJECT_ROOT,
  'data/raw/gallery-cards.raw.json',
);

/**
 * Set-name dictionary used to canonicalize the raw H1 / section-header text
 * on the errata pages. Seeded with a hardcoded fallback so the scraper still
 * works when the gallery hasn't been scraped yet, and *extended at runtime*
 * with every unique `cardSet` found in the latest gallery scrape — so a
 * newly-released set is auto-recognised without any code change.
 *
 * Populated in `main()` by `loadKnownSets()`.
 */
let KNOWN_SETS: Record<string, string> = {
  ORIGINS: 'Origins',
  SPIRITFORGED: 'Spiritforged',
  UNLEASHED: 'Unleashed',
  VENDETTA: 'Vendetta',
  'PROVING GROUNDS': 'Proving Grounds',
};

/**
 * Merge every unique `cardSet` from the last gallery scrape into
 * `KNOWN_SETS`. Silently a no-op if the scrape file doesn't exist (e.g.
 * first run before `scrape:gallery`).
 */
async function loadKnownSets(): Promise<void> {
  try {
    const buf = await fs.readFile(GALLERY_RAW_PATH, 'utf8');
    const cards = JSON.parse(buf) as Array<{ cardSet?: string }>;
    let added = 0;
    for (const c of cards) {
      if (!c.cardSet) continue;
      const key = c.cardSet.toUpperCase().trim();
      if (!(key in KNOWN_SETS)) {
        KNOWN_SETS[key] = c.cardSet;
        added++;
      }
    }
    const total = Object.keys(KNOWN_SETS).length;
    if (added > 0) {
      console.log(
        `[errata] Auto-learned ${added} new set name(s) from gallery scrape (${total} total).`,
      );
    }
  } catch {
    console.log(
      '[errata] No gallery scrape found — falling back to the hardcoded set list.',
    );
  }
}

function normalizeSetKey(s: string): string {
  return s
    .toUpperCase()
    .replace(/RIFTBOUND[:\s]+/, '')
    .replace(/CARD\s+ERRATA/, '')
    .replace(/ERRATA\s+UPDATES?/, '')
    .replace(/ERRATA/, '')
    .replace(/CARDS?/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectSet(fromText: string | null): string | null {
  if (!fromText) return null;
  const key = normalizeSetKey(fromText);
  if (KNOWN_SETS[key]) return KNOWN_SETS[key];
  // Substring fallback — if the normalized text CONTAINS a known set name,
  // use that. Covers "Rise of the Machines Cards" (section header) even
  // when the exact uppercased form differs slightly.
  for (const [ucKey, canonical] of Object.entries(KNOWN_SETS)) {
    if (key.includes(ucKey)) return canonical;
  }
  return null;
}

/**
 * Replace typographic quotes / dashes with ASCII equivalents so future
 * comparisons against the scraper-produced ability text don't false-mismatch
 * on `it's` (U+2019) vs `it's` (U+0027).
 */
export function normalizeErrataText(text: string): string {
  return text
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function slug(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function dismissCookies(page: Page): Promise<void> {
  const reject = page.locator('button.osano-cm-denyAll').first();
  if ((await reject.count().catch(() => 0)) > 0) {
    try {
      await reject.click({ timeout: 3000 });
      await page.waitForTimeout(400);
    } catch {}
  }
}

/**
 * Read the rules hub and return every anchor whose text or URL mentions
 * "errata". Absolute URLs (external, http/https) only.
 */
async function discoverErrataLinks(page: Page): Promise<string[]> {
  await page.goto(HUB_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(2000);
  await dismissCookies(page);

  const links: string[] = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];
    const seen = new Set<string>();
    for (const a of anchors) {
      const href = a.href;
      const text = (a.innerText || a.textContent || '').trim();
      if (!href.startsWith('http')) continue;
      const looksErrata =
        /errata/i.test(href) || /errata/i.test(text);
      if (looksErrata) seen.add(href);
    }
    return Array.from(seen);
  });

  return links;
}

/**
 * Walk one errata page and produce one `CardErrata` per card. Supports the
 * three layouts described at the top of the file.
 */
async function extractErrataFromPage(
  page: Page,
  url: string,
): Promise<CardErrata[]> {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(2000);
  await dismissCookies(page);

  type RawSection = {
    cardName: string;
    setHint: string | null;
    newParas: string[];
    oldParas: string[];
  };
  const raw = await page.evaluate((): {
    h1Text: string | null;
    sections: RawSection[];
    warnings: string[];
  } => {
    const article =
      document.querySelector('article') ??
      document.querySelector('main') ??
      document.body;

    // Find the page title (first H1 containing "ERRATA" or "UPDATES") so we
    // can (a) skip it and (b) fall back on it for set detection.
    const h1s = Array.from(article.querySelectorAll('h1')) as HTMLElement[];
    let pageTitle: HTMLElement | null = null;
    for (const h of h1s) {
      const t = (h.innerText || '').trim();
      if (/errata|updates?/i.test(t)) {
        pageTitle = h;
        break;
      }
    }
    const h1Text = pageTitle ? pageTitle.innerText.trim() : null;

    const NAME_TAGS = new Set(['H1', 'H2', 'H3']);
    const MARKER_TAGS = new Set(['H4', 'H5', 'P', 'STRONG', 'DIV']);
    const CONTENT_TAGS = new Set(['P', 'LI']);

    const sections: RawSection[] = [];
    const warnings: string[] = [];

    let currentSet: string | null = null;
    let currentCard: RawSection | null = null;
    let state: 'new' | 'old' | null = null;
    let started = pageTitle === null;
    // Guard so nested <strong>[NEW TEXT]</strong> inside <p>[NEW TEXT]</p>
    // doesn't fire the marker twice back-to-back.
    let lastMarkerText: string | null = null;
    let lastPushed: HTMLElement | null = null;

    const flush = (): void => {
      if (!currentCard) return;
      if (currentCard.newParas.length === 0) {
        warnings.push(`Skipping "${currentCard.cardName}" — no [NEW TEXT] content`);
      } else {
        sections.push(currentCard);
      }
      currentCard = null;
    };

    const walker = document.createTreeWalker(article, NodeFilter.SHOW_ELEMENT);
    let node: Node | null = walker.currentNode;
    while (node) {
      const el = node as HTMLElement;
      const tag = el.tagName;
      const text = (el.innerText || '').trim();

      if (el === pageTitle) {
        started = true;
        node = walker.nextNode();
        continue;
      }
      if (!started) {
        node = walker.nextNode();
        continue;
      }
      // Article usually ends with a "Related Articles" H2 or similar.
      if (/^RELATED\s+ARTICLES?$/i.test(text)) {
        break;
      }

      // 1. Markers (mode switches). Match on the element's whole text, but
      //    only if it's *just* the marker (avoid catching text that mentions
      //    "[NEW TEXT]" as part of a paragraph).
      if (MARKER_TAGS.has(tag) && text.length < 40) {
        // The Radiance page puts the separator and the marker in one
        // paragraph: <p>▲<br><strong>[OLD TEXT]</strong></p>.
        const marker = text.replace(/^▲\s*/, '');
        if (/^\[?\s*NEW\s+TEXT\s*\]?$/i.test(marker)) {
          if (lastMarkerText !== 'new') state = 'new';
          lastMarkerText = 'new';
          node = walker.nextNode();
          continue;
        }
        if (/^\[?\s*OLD\s+TEXT\s*\]?$/i.test(marker)) {
          if (lastMarkerText !== 'old') state = 'old';
          lastMarkerText = 'old';
          node = walker.nextNode();
          continue;
        }
        if (text === '▲') {
          // Marker separator — leave state as-is.
          node = walker.nextNode();
          continue;
        }
      }
      lastMarkerText = null;

      // 2. Section header ("Origins Cards" / "Spiritforged Cards" ...).
      //    These can be in H1, H2 or H3 depending on the page. We keep the
      //    raw text and let the Node side map it to a canonical set name.
      if (NAME_TAGS.has(tag) && /\bcards?\b/i.test(text) && text.length < 40) {
        flush();
        state = null;
        currentSet = text; // resolved on the Node side via detectSet()
        node = walker.nextNode();
        continue;
      }

      // 3. Card name candidate — an H1/H2/H3 that isn't the page title, isn't
      //    a section header, and looks like a short line.
      if (NAME_TAGS.has(tag) && text.length > 0 && text.length < 80) {
        // Guard against non-card headings like "You can find..." (unlikely
        // in the wild since the CMS uses <p> for prose).
        flush();
        currentCard = {
          cardName: text,
          setHint: currentSet,
          newParas: [],
          oldParas: [],
        };
        state = null;
        node = walker.nextNode();
        continue;
      }

      // 4. Content — P or LI while a state is set.
      if (currentCard && state && CONTENT_TAGS.has(tag)) {
        if (text && !/^\[?(NEW|OLD)\s+TEXT\]?$/i.test(text) && text !== '▲') {
          const buf = state === 'new' ? currentCard.newParas : currentCard.oldParas;
          // Skip elements nested inside the last one pushed (e.g. <li><p>x</p></li>):
          // their text is already in it. Compare elements, not text, because a
          // card can repeat a line in sibling paragraphs.
          if (!lastPushed?.contains(el)) {
            buf.push(text);
            lastPushed = el;
          }
        }
        // Fallthrough for possible UL children — the walker will visit LI
        // separately.
      }

      node = walker.nextNode();
    }
    flush();

    return { h1Text, sections, warnings };
  });

  const pageSet = detectSet(raw.h1Text);
  if (!pageSet) {
    console.warn(
      `[errata] Could not determine page-level set from h1: ${raw.h1Text ?? '(missing)'} @ ${url}`,
    );
  }
  for (const w of raw.warnings) console.warn(`[errata] ${w}`);

  const errata: CardErrata[] = raw.sections.map((s) => {
    const corrected = normalizeErrataText(s.newParas.join('\n'));
    const original = s.oldParas.length
      ? normalizeErrataText(s.oldParas.join('\n'))
      : null;
    // Section header set beats the page title (relevant on multi-set pages).
    const setName = detectSet(s.setHint) ?? pageSet ?? null;
    const setSlug = setName ? slug(setName) : 'unknown';
    return {
      errataCode: `${setSlug}-${slug(s.cardName)}`,
      cardName: s.cardName,
      cardSet: setName ?? undefined,
      original,
      corrected,
      sourceUrl: url,
    };
  });

  return errata;
}

async function main(): Promise<void> {
  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });

  // Extend the set dictionary with whatever the last gallery scrape saw.
  // This makes "new set released" a fully automatic case — no code edit
  // required as long as `scrape:gallery` ran first (which the `update`
  // script guarantees).
  await loadKnownSets();

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    viewport: { width: 1440, height: 900 },
  });
  await context.addInitScript(
    "if (typeof globalThis.__name !== 'function') { globalThis.__name = function(fn) { return fn; }; }",
  );
  const page = await context.newPage();

  console.log(`Discovering errata links from ${HUB_URL}`);
  const links = await discoverErrataLinks(page);
  console.log(`  found ${links.length} errata link(s):`);
  for (const l of links) console.log(`    - ${l}`);

  const all: CardErrata[] = [];
  for (const url of links) {
    console.log(`Scraping ${url}`);
    try {
      const errata = await extractErrataFromPage(page, url);
      console.log(`  → ${errata.length} errata entries`);
      all.push(...errata);
    } catch (err) {
      console.warn(`  failed: ${(err as Error).message}`);
    }
  }

  await browser.close();

  await fs.writeFile(OUT_PATH, JSON.stringify(all, null, 2), 'utf8');
  console.log(
    `Wrote ${all.length} errata rows → ${path.relative(PROJECT_ROOT, OUT_PATH)}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
