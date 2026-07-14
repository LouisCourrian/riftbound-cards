/**
 * Step 1 — Network discovery.
 *
 * Boot the Card Gallery in a headless browser, capture every response, save
 * every JSON payload under `data/raw/network/`, and produce
 * `data/raw/network-report.json` — a summary of what looked like card data.
 *
 * This script deliberately does NOT try to parse cards yet: it only sniffs
 * whether the frontend calls a JSON endpoint we could reuse in
 * `gallery.scraper.ts` (step 2).
 */

import { chromium, type Page, type Response } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const GALLERY_URL =
  process.env.GALLERY_URL ?? 'https://playriftbound.com/en-us/card-gallery/';

const PROJECT_ROOT = process.cwd();
const NETWORK_DIR = path.resolve(PROJECT_ROOT, 'data/raw/network');
const REPORT_PATH = path.resolve(PROJECT_ROOT, 'data/raw/network-report.json');

/**
 * Keys that suggest a JSON response contains card-related data.
 * Matched case-insensitively against every key found in the response body.
 * Kept in sync with the spec — do not silently expand this list.
 */
const CARD_KEYWORDS: ReadonlySet<string> = new Set(
  [
    'card',
    'cards',
    'name',
    'rarity',
    'domain',
    'cardType',
    'ability',
    'energy',
    'power',
    'might',
    'image',
  ].map((k) => k.toLowerCase()),
);

export type NetworkReportEntry = {
  url: string;
  method: string;
  status: number;
  contentType: string | null;
  responseSize: number;
  possibleCardData: boolean;
  sampleKeys: string[];
  savedFilePath?: string;
};

function safeFilename(url: string, index: number): string {
  const cleaned = url
    .replace(/^https?:\/\//, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 120);
  return `${String(index).padStart(4, '0')}_${cleaned || 'response'}.json`;
}

/**
 * Recursively collect object keys up to `maxDepth`. Arrays contribute their
 * first few children so we don't blow up on huge lists.
 */
function walkKeys(
  value: unknown,
  out: Set<string>,
  depth = 0,
  maxDepth = 4,
): void {
  if (out.size > 200) return;
  if (depth >= maxDepth || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 8)) {
      walkKeys(item, out, depth + 1, maxDepth);
    }
    return;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    out.add(key);
    walkKeys((value as Record<string, unknown>)[key], out, depth + 1, maxDepth);
  }
}

function looksJson(body: string, contentType: string | null): boolean {
  if (contentType && /application\/(?:json|.*\+json)/i.test(contentType)) return true;
  const trimmed = body.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

function keysMatchCardData(keys: Iterable<string>): boolean {
  for (const k of keys) {
    if (CARD_KEYWORDS.has(k.toLowerCase())) return true;
  }
  return false;
}

/**
 * Scroll the whole page so lazy-loaded resources (fonts, images, XHR pages)
 * get a chance to fire. Runs entirely in the browser context.
 */
async function autoScroll(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      let total = 0;
      const step = 600;
      const maxTravel = Math.max(document.body.scrollHeight * 3, 20000);
      const timer = window.setInterval(() => {
        window.scrollBy(0, step);
        total += step;
        if (total >= maxTravel) {
          window.clearInterval(timer);
          resolve();
        }
      }, 200);
    });
  });
}

async function main(): Promise<void> {
  await fs.mkdir(NETWORK_DIR, { recursive: true });
  await fs.mkdir(path.dirname(REPORT_PATH), { recursive: true });

  const entries: NetworkReportEntry[] = [];
  let savedCounter = 0;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    viewport: { width: 1440, height: 900 },
  });
  // Shim tsx/esbuild's `__name` helper so page.evaluate callbacks that use
  // inner arrows don't crash in the browser context.
  await context.addInitScript(
    "if (typeof globalThis.__name !== 'function') { globalThis.__name = function(fn) { return fn; }; }",
  );
  const page = await context.newPage();

  page.on('response', async (response: Response) => {
    const url = response.url();
    const method = response.request().method();
    const status = response.status();
    const headers = response.headers();
    const contentType = headers['content-type'] ?? null;

    let bodyStr = '';
    let responseSize = 0;
    try {
      const buf = await response.body();
      responseSize = buf.length;
      bodyStr = buf.toString('utf8');
    } catch {
      // Redirect/no-body/aborted response — record metadata only.
      entries.push({
        url,
        method,
        status,
        contentType,
        responseSize: 0,
        possibleCardData: false,
        sampleKeys: [],
      });
      return;
    }

    let possibleCardData = false;
    let sampleKeys: string[] = [];
    let savedFilePath: string | undefined;

    if (bodyStr.length > 0 && looksJson(bodyStr, contentType)) {
      try {
        const parsed: unknown = JSON.parse(bodyStr);
        const keySet = new Set<string>();
        walkKeys(parsed, keySet);
        sampleKeys = Array.from(keySet).slice(0, 50);
        possibleCardData = keysMatchCardData(keySet);

        const idx = savedCounter++;
        const filename = safeFilename(url, idx);
        const filePath = path.join(NETWORK_DIR, filename);
        await fs.writeFile(filePath, JSON.stringify(parsed, null, 2), 'utf8');
        savedFilePath = path
          .relative(PROJECT_ROOT, filePath)
          .split(path.sep)
          .join('/');
      } catch {
        // Body advertised JSON but did not parse. Fall through as non-JSON.
      }
    }

    entries.push({
      url,
      method,
      status,
      contentType,
      responseSize,
      possibleCardData,
      sampleKeys,
      savedFilePath,
    });
  });

  console.log(`Navigating to ${GALLERY_URL} …`);
  try {
    await page.goto(GALLERY_URL, { waitUntil: 'networkidle', timeout: 60_000 });
  } catch (err) {
    console.warn(
      `page.goto did not reach networkidle cleanly: ${(err as Error).message}`,
    );
  }

  // Nudge the gallery into loading its lazy content.
  try {
    await autoScroll(page);
  } catch (err) {
    console.warn(`autoScroll failed: ${(err as Error).message}`);
  }
  await page.waitForTimeout(3000);

  await browser.close();

  await fs.writeFile(REPORT_PATH, JSON.stringify(entries, null, 2), 'utf8');

  const jsonEntries = entries.filter((e) => e.savedFilePath);
  const cardCandidates = entries.filter((e) => e.possibleCardData);

  console.log(
    `Captured ${entries.length} responses; ` +
      `${jsonEntries.length} JSON payload(s) saved to ${path.relative(
        PROJECT_ROOT,
        NETWORK_DIR,
      )}; ` +
      `${cardCandidates.length} flagged as possible card data.`,
  );
  console.log(`Report: ${path.relative(PROJECT_ROOT, REPORT_PATH)}`);

  if (cardCandidates.length > 0) {
    console.log('Top card-data candidates:');
    for (const entry of cardCandidates.slice(0, 5)) {
      console.log(
        `  - ${entry.url} → ${entry.savedFilePath ?? '(not saved)'}`,
      );
    }
  } else {
    console.log(
      'No JSON payload matched card keywords — expect step 2 (gallery.scraper) to fall back to DOM scraping.',
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
