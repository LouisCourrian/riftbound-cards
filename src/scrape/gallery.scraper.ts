/**
 * Step 2 — Iterate the Card Gallery grid, open every card's detail panel via
 * hash navigation, extract raw fields with `parseModalToRawCard`, and dump
 * the union to `data/raw/gallery-cards.raw.json`.
 *
 * The Card Gallery does not expose a machine-readable card feed (see
 * `network-discovery` output), so we operate against the DOM.
 */

import { chromium, type Page } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseModalToRawCard } from './modal-parser.js';
import { extraCopies } from '../normalize/restore-hidden-cards.js';
import type { RawGalleryCard } from '../types/card.js';
import type { ReviewEntry } from '../types/errata.js';

const GALLERY_URL =
  process.env.GALLERY_URL ?? 'https://playriftbound.com/en-us/card-gallery/';

const PROJECT_ROOT = process.cwd();
const OUT_PATH = path.resolve(PROJECT_ROOT, 'data/raw/gallery-cards.raw.json');
/** Codes the gallery lists more than once: each hides another card. */
const EXTRA_PATH = path.resolve(PROJECT_ROOT, 'data/raw/gallery-extra-copies.json');
const REVIEW_PATH = path.resolve(PROJECT_ROOT, 'data/normalized/review-needed.json');
const SCREENSHOTS_DIR = path.resolve(PROJECT_ROOT, 'data/raw/screenshots');

async function main(): Promise<void> {
  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await fs.mkdir(path.dirname(REVIEW_PATH), { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    viewport: { width: 1440, height: 900 },
  });
  // tsx/esbuild wraps inner arrows with `__name(fn, "name")` via its
  // keep-names option. When Playwright ships an evaluate callback to the
  // browser as a string, `__name` is undefined there. Shim it as raw source
  // so the shim itself does not need `__name`.
  await context.addInitScript(
    "if (typeof globalThis.__name !== 'function') { globalThis.__name = function(fn) { return fn; }; }",
  );
  const page = await context.newPage();

  console.log(`Loading gallery: ${GALLERY_URL}`);
  await page.goto(GALLERY_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(3000);
  await dismissCookies(page);

  // Switch the Set filter to "All Sets" — the default only shows the newest set.
  await selectAllSets(page);

  // Force all cards into the DOM by scrolling.
  await autoScroll(page);

  // Collect every card link across every grid — when "All Sets" is active
  // the page renders one <div data-testid="card-grid"> per set, so we must
  // iterate them all instead of just the first one.
  type Link = { code: string; name: string; section?: string };
  const links: Link[] = await page.evaluate(() => {
    const grids = Array.from(
      document.querySelectorAll('[data-testid="card-grid"]'),
    ) as HTMLElement[];
    if (grids.length === 0) return [];

    const anchors: HTMLAnchorElement[] = [];
    for (const g of grids) {
      anchors.push(
        ...(Array.from(
          g.querySelectorAll('a[href^="#card-gallery--"]'),
        ) as HTMLAnchorElement[]),
      );
    }

    // Section headers (<h3>) group the anchors visually. Walk the common
    // ancestor of every grid to enumerate them once, then attach each anchor
    // to the closest preceding <h3>.
    const commonAncestor: HTMLElement =
      (grids[0] as HTMLElement).parentElement ?? (grids[0] as HTMLElement);
    const walker = document.createTreeWalker(
      commonAncestor,
      NodeFilter.SHOW_ELEMENT,
    );
    const orderedH3Positions: Array<{ el: HTMLElement; text: string }> = [];
    let n: Node | null = walker.currentNode;
    while (n) {
      if ((n as Element).tagName === 'H3') {
        orderedH3Positions.push({
          el: n as HTMLElement,
          text: (n as HTMLElement).innerText.trim(),
        });
      }
      n = walker.nextNode();
    }
    const cmp = (a: Element, b: Element): number => {
      const p = a.compareDocumentPosition(b);
      if (p & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (p & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    };
    return anchors.map((a) => {
      const href = a.getAttribute('href') || '';
      const code = href.replace('#card-gallery--', '');
      const name = a.getAttribute('aria-label') || '';
      let section: string | undefined;
      for (const h3 of orderedH3Positions) {
        if (cmp(h3.el, a) <= 0) section = h3.text;
        else break;
      }
      return { code, name, section };
    });
  });

  // Deduplicate on code — same card can appear more than once.
  const dedup = new Map<string, Link>();
  for (const l of links) {
    if (l.code && !dedup.has(l.code)) dedup.set(l.code, l);
  }
  const uniqueLinks = Array.from(dedup.values());
  console.log(`Discovered ${uniqueLinks.length} unique card codes.`);
  const extra = extraCopies(links.map((l) => l.code).filter(Boolean));
  await fs.writeFile(EXTRA_PATH, JSON.stringify(extra, null, 2), 'utf8');
  if (Object.keys(extra).length > 0) {
    console.warn(
      `The gallery lists cards more than once, others are hidden: ${Object.keys(extra).join(', ')}`,
    );
  }

  const cards: RawGalleryCard[] = [];
  const reviews: ReviewEntry[] = [];
  let done = 0;

  for (const link of uniqueLinks) {
    const cardUrl = `${GALLERY_URL.replace(/\/$/, '')}/#card-gallery--${link.code}`;
    try {
      await page.evaluate((code: string) => {
        // Prefer clicking the anchor so React state updates the same way as
        // a real user click; fall back to setting the hash directly. With
        // "All Sets" active there is one grid per set — search across all.
        const anchor = document.querySelector<HTMLAnchorElement>(
          `[data-testid="card-grid"] a[href="#card-gallery--${code}"]`,
        );
        if (anchor) anchor.click();
        else window.location.hash = `#card-gallery--${code}`;
      }, link.code);

      const raw = await parseModalToRawCard(page, {
        cardCode: link.code,
        sourceUrl: cardUrl,
      });

      // Trust the anchor's aria-label as the authoritative full name if the
      // extractor missed it.
      if (!raw.name || raw.name === '') raw.name = link.name;
      if (!raw.fullName) raw.fullName = link.name;

      // Sanity check: if we captured no useful fields, treat as a failure.
      const looksEmpty =
        !raw.cardType &&
        !raw.rarity &&
        !raw.artist &&
        !raw.domain &&
        (raw.cardTypeLabels?.length ?? 0) === 0;
      if (looksEmpty) {
        const shot = path.join(SCREENSHOTS_DIR, `${link.code}.png`);
        await page.screenshot({ path: shot }).catch(() => {});
        reviews.push({
          reason: 'card-missing-card-type',
          message: `Modal parse yielded no field data for ${link.code}`,
          cardName: link.name,
          cardCode: link.code,
          details: { screenshot: path.relative(PROJECT_ROOT, shot).split(path.sep).join('/') },
        });
      }

      cards.push(raw);
      // Close the panel with Escape so the next click routes cleanly.
      await page.keyboard.press('Escape').catch(() => {});
    } catch (err) {
      const shot = path.join(SCREENSHOTS_DIR, `${link.code}.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      reviews.push({
        reason: 'card-missing-card-type',
        message: `Exception while parsing modal for ${link.code}: ${(err as Error).message}`,
        cardName: link.name,
        cardCode: link.code,
        details: { screenshot: path.relative(PROJECT_ROOT, shot).split(path.sep).join('/') },
      });
    }

    done++;
    if (done % 20 === 0 || done === uniqueLinks.length) {
      console.log(`  ${done}/${uniqueLinks.length} cards processed`);
    }

    // Tiny yield to avoid pounding the SPA.
    await page.waitForTimeout(150);
  }

  await browser.close();

  await fs.writeFile(OUT_PATH, JSON.stringify(cards, null, 2), 'utf8');

  // Merge screenshot review entries with any existing review file so we don't
  // trash entries already produced by other stages.
  let existingReviews: ReviewEntry[] = [];
  try {
    const buf = await fs.readFile(REVIEW_PATH, 'utf8');
    existingReviews = JSON.parse(buf) as ReviewEntry[];
  } catch {
    existingReviews = [];
  }
  const mergedReviews = [
    ...existingReviews.filter(
      (e) => !(e.reason === 'card-missing-card-type' && e.details?.['screenshot']),
    ),
    ...reviews,
  ];
  await fs.writeFile(REVIEW_PATH, JSON.stringify(mergedReviews, null, 2), 'utf8');

  console.log(`Wrote ${cards.length} cards to ${path.relative(PROJECT_ROOT, OUT_PATH)}`);
  console.log(
    `${reviews.length} card(s) flagged for review at ${path.relative(PROJECT_ROOT, REVIEW_PATH)}`,
  );
}

/**
 * The gallery defaults to a single-set view (the newest set). Click the
 * "All Sets" radio inside the Set accordion so the grid lists every set at
 * once.
 *
 * Any failure here is fatal: carrying on with the default set alone would
 * hand the seed step a corpus where every other set looks "missing".
 */
async function selectAllSets(page: Page): Promise<void> {
  // Some viewports collapse the filter panel behind a "Show Filters" button.
  const showFilters = page.locator('button:has-text("Show Filters")').first();
  if ((await showFilters.count().catch(() => 0)) > 0 && (await showFilters.isVisible().catch(() => false))) {
    try {
      await showFilters.click({ timeout: 3000 });
      await page.waitForTimeout(400);
    } catch {}
  }

  // Open the "Set" accordion (idempotent — if already open we just skip).
  const trigger = page.locator('[data-testid="card-sets-trigger"]').first();
  if ((await trigger.count().catch(() => 0)) === 0) {
    throw new Error('Set filter not found — the gallery markup may have changed.');
  }
  const expanded = await trigger.getAttribute('aria-expanded').catch(() => 'false');
  if (expanded !== 'true') {
    try {
      await trigger.click({ timeout: 3000 });
      await page.waitForTimeout(500);
    } catch {}
  }

  const beforeCount = await page
    .locator('[data-testid="card-grid"] a[href^="#card-gallery--"]')
    .count()
    .catch(() => 0);

  const allSets = page
    .locator('[data-testid="card-sets-radio-group-item-all"]')
    .first();
  if ((await allSets.count().catch(() => 0)) === 0) {
    throw new Error('"All Sets" radio not found — the gallery markup may have changed.');
  }
  try {
    await allSets.click({ timeout: 10_000 });
  } catch (err) {
    throw new Error(`Clicking "All Sets" failed: ${(err as Error).message}`);
  }

  // Wait for the grid to grow past the single-set baseline. "All Sets" adds
  // extra <div data-testid="card-grid"> siblings — sum every grid's anchors.
  await page
    .waitForFunction(
      (baseline) => {
        const grids = Array.from(
          document.querySelectorAll('[data-testid="card-grid"]'),
        );
        let total = 0;
        for (const g of grids) {
          total += g.querySelectorAll('a[href^="#card-gallery--"]').length;
        }
        return total > baseline;
      },
      beforeCount,
      { timeout: 15_000 },
    )
    .catch(() => {
      throw new Error(
        `Grid did not grow after selecting "All Sets" (still ${beforeCount} cards).`,
      );
    });
  await page.waitForTimeout(800);
  const afterCount = await page
    .locator('[data-testid="card-grid"] a[href^="#card-gallery--"]')
    .count();
  const gridsCount = await page
    .locator('[data-testid="card-grid"]')
    .count();
  console.log(
    `Set filter → All Sets (${gridsCount} grid(s), anchors ${beforeCount} → ${afterCount})`,
  );
}

async function dismissCookies(page: Page): Promise<void> {
  // The Osano banner is pinned to the bottom of the viewport and can show up
  // several seconds after load (slow CI runners). If it lands after we tried
  // to dismiss it, it intercepts every click near the bottom edge — including
  // "All Sets", the last radio of the Set filter. Hide it outright so a late
  // banner can never swallow a click, then still decline when it's there.
  await page
    .addStyleTag({ content: '.osano-cm-window { display: none !important; }' })
    .catch(() => {});
  const reject = page.locator('button.osano-cm-denyAll').first();
  try {
    await reject.waitFor({ state: 'attached', timeout: 10_000 });
    await reject.evaluate((el) => (el as HTMLElement).click());
    await page.waitForTimeout(500);
  } catch {}
}

async function autoScroll(page: Page): Promise<void> {
  // The grid virtualizes? Assume worst case — scroll far and back.
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      let travel = 0;
      const step = 900;
      const maxTravel = Math.max(document.body.scrollHeight * 4, 40000);
      const t = window.setInterval(() => {
        window.scrollBy(0, step);
        travel += step;
        if (travel >= maxTravel) {
          window.clearInterval(t);
          window.scrollTo(0, 0);
          resolve();
        }
      }, 120);
    });
  });
  await page.waitForTimeout(1000);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
