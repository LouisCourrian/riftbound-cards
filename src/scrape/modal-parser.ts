/**
 * Extract a `RawGalleryCard` from the currently-open card detail panel.
 *
 * The Card Gallery renders the detail panel as a plain <div> (no dialog role,
 * no test id) but its structure is very regular:
 *   <div>
 *     <h6>Energy</h6><div><p>4</p></div>
 *     <h6>Card Type</h6><div><div><p>Unit</p></div><div><p>Champion</p></div></div>
 *     ...
 *   </div>
 * So we walk the panel depth-first, use each <h6> as a label anchor, and
 * collect every <p> that follows until the next <h6>.
 *
 * `Ability` is special: the DOM replaces symbols like [S] with <img> icons
 * that disappear from innerText. The main card <img alt> keeps them intact,
 * so we prefer the alt-derived ability text.
 */

import type { Page } from 'playwright';
import type { RawGalleryCard } from '../types/card.js';

const KNOWN_LABELS = [
  'Energy',
  'Power',
  'Might',
  'Domain',
  'Card Type',
  'Tags',
  'Ability',
  'Rarity',
  'Artist',
  'Card Set',
] as const;
type KnownLabel = (typeof KNOWN_LABELS)[number];

/**
 * Waits for the detail panel to appear, then extracts everything we can see.
 * The panel is detected by counting how many known labels are present in an
 * element's innerText — avoids depending on obfuscated CSS class names.
 */
export async function parseModalToRawCard(
  page: Page,
  opts: { cardCode: string; sourceUrl?: string } = { cardCode: '' },
): Promise<RawGalleryCard> {
  // 1. Wait for the panel: any element that surfaces ≥ 3 known labels.
  await page
    .waitForFunction(
      (labels) => {
        const wanted = labels as string[];
        const all = Array.from(
          document.querySelectorAll('section, aside, div'),
        ) as HTMLElement[];
        return all.some((el) => {
          const t = el.innerText;
          if (!t || t.length > 8000 || t.length < 40) return false;
          return wanted.filter((w) => t.includes(w)).length >= 3;
        });
      },
      KNOWN_LABELS as unknown as string[],
      { timeout: 10_000 },
    )
    .catch(() => {
      // Non-fatal — the extractor below will report an empty result.
    });

  // 2. Wait for the main card image src to resolve to a real URL. The gallery
  // lazy-loads images: initial src is a `data:image/svg+xml` placeholder, and
  // the real CDN URL only appears once the img enters the viewport. Without
  // this wait, imageUrl would be the placeholder for every card.
  await page
    .waitForFunction(
      () => {
        const img =
          document.querySelector<HTMLImageElement>('img.main-card-image') ??
          document.querySelector<HTMLImageElement>(
            'img[class*="main-card-image"]',
          );
        if (!img) return false;
        const src = img.currentSrc || img.getAttribute('src') || '';
        return src.length > 0 && !src.startsWith('data:');
      },
      undefined,
      { timeout: 8_000 },
    )
    .catch(() => {
      // Non-fatal: we'll report `null` imageUrl and let review-needed catch it.
    });

  // 3. Extract the field bag entirely inside the browser context.
  const extracted = await page.evaluate((labels: string[]): {
    fields: Record<string, string[]>;
    imageSrc: string | null;
    imageAlt: string | null;
    fullName: string | null;
    debugMatches: number;
  } => {
    const known = new Set(labels);

    // Locate the detail panel by label density.
    const candidates = Array.from(
      document.querySelectorAll('section, aside, div'),
    ) as HTMLElement[];
    let panel: HTMLElement | null = null;
    let bestScore = -1;
    for (const el of candidates) {
      const t = el.innerText;
      if (!t || t.length > 8000 || t.length < 40) continue;
      const matches = labels.filter((w) => t.includes(w)).length;
      if (matches < 3) continue;
      // Prefer more matches, then smaller (== deeper / tighter) elements.
      const score = matches * 10000 - t.length;
      if (score > bestScore) {
        bestScore = score;
        panel = el;
      }
    }

    if (!panel) {
      return {
        fields: {},
        imageSrc: null,
        imageAlt: null,
        fullName: null,
        debugMatches: 0,
      };
    }

    // Walk depth-first, keying <p> texts by the last <h6> label we saw.
    const fields: Record<string, string[]> = {};
    let currentLabel: string | null = null;
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_ELEMENT);
    let node: Node | null = walker.currentNode;
    while (node) {
      const el = node as Element;
      if (el.tagName === 'H6') {
        const label = (el as HTMLElement).innerText.trim();
        if (known.has(label)) {
          currentLabel = label;
          if (!(label in fields)) fields[label] = [];
        } else {
          currentLabel = null;
        }
      } else if (currentLabel && el.tagName === 'P') {
        const txt = (el as HTMLElement).innerText.trim();
        if (txt) fields[currentLabel]!.push(txt);
      }
      node = walker.nextNode();
    }

    // Main card image (largest one under the panel or its nearest ancestor).
    let scope: HTMLElement | null = panel;
    let mainImg: HTMLImageElement | null = null;
    for (let i = 0; i < 6 && scope && !mainImg; i++) {
      mainImg =
        scope.querySelector<HTMLImageElement>(
          'img.main-card-image, img[class*="main-card-image"]',
        ) ??
        scope.querySelector<HTMLImageElement>('img[data-testid="mediaImage"]');
      if (mainImg) break;
      scope = scope.parentElement;
    }

    // fullName is exposed via the currently active grid anchor.
    const hash = window.location.hash;
    const code = hash.replace('#card-gallery--', '');
    const anchor = document.querySelector<HTMLAnchorElement>(
      `a[href="#card-gallery--${code}"]`,
    );
    const fullName = anchor?.getAttribute('aria-label') ?? null;

    return {
      fields,
      imageSrc: mainImg?.currentSrc || mainImg?.getAttribute('src') || null,
      imageAlt: mainImg?.getAttribute('alt') ?? null,
      fullName,
      debugMatches: bestScore >= 0 ? Math.floor(bestScore / 10000) : 0,
    };
  }, KNOWN_LABELS as unknown as string[]);

  const get = (label: KnownLabel): string[] => extracted.fields[label] ?? [];
  const first = (label: KnownLabel): string | undefined => get(label)[0];

  const cardCode = opts.cardCode || undefined;
  const { setCode, cardNumber } = splitCardCode(cardCode);

  // Prefer alt-derived ability text (preserves [S], [Burn 1], [NO TEXT]).
  const abilityFromAlt = extractAbilityFromAlt(
    extracted.imageAlt,
    extracted.fullName,
  );
  const abilityFromDom = get('Ability').join('\n').trim() || null;
  const rawAbility = abilityFromAlt ?? abilityFromDom;
  const abilityOriginal = normalizeAbility(rawAbility);

  const panelTypeLabels = get('Card Type');
  const altTypes = extractCardTypesFromAlt(extracted.imageAlt);
  const cardTypeLabels = resolveCardTypeLabels(panelTypeLabels, altTypes);
  if (cardTypeLabels !== panelTypeLabels) {
    console.warn(
      `  ${opts.cardCode}: Card Type panel says ${JSON.stringify(panelTypeLabels)}, ` +
        `image alt says ${JSON.stringify(altTypes)} — using the alt.`,
    );
  }
  const cardType = cardTypeLabels[0];

  const tags = splitTags(get('Tags'));

  // The Domain panel renders one <div><img/><p>Name</p></div> per symbol
  // printed in the card frame, so a bi-domain legend yields two <p>. Read
  // them all — taking only the first silently drops half the identity.
  const domains = splitDomains(get('Domain'));

  const power = parseInteger(first('Power'));

  const raw: RawGalleryCard = {
    cardCode,
    name: extractName(extracted.fullName ?? '') || (extracted.fullName ?? ''),
    subtitle: extractSubtitle(extracted.fullName ?? ''),
    fullName: extracted.fullName ?? undefined,
    setCode,
    cardSet: first('Card Set'),
    cardNumber,
    rarity: first('Rarity'),
    domain: domains[0],
    domains: domains.length ? domains : undefined,
    cardType,
    cardTypeLabels: cardTypeLabels.length ? cardTypeLabels : undefined,
    tags: tags.length ? tags : undefined,
    energy: parseInteger(first('Energy')),
    power,
    might: parseInteger(first('Might')),
    abilityOriginal,
    artist: first('Artist') ?? null,
    imageUrl: stripImageQuery(extracted.imageSrc),
    sourceUrl: opts.sourceUrl,
    scrapedAt: new Date().toISOString(),
  };

  return raw;
}

/**
 * Split `ven-r01` → { setCode: "ven", cardNumber: "r01" }.
 * Split `ven-002-166` → { setCode: "ven", cardNumber: "002-166" }.
 */
export function splitCardCode(code: string | undefined): {
  setCode?: string;
  cardNumber?: string;
} {
  if (!code) return {};
  const idx = code.indexOf('-');
  if (idx < 0) return { setCode: code };
  return { setCode: code.slice(0, idx), cardNumber: code.slice(idx + 1) };
}

/**
 * The main image alt reads:
 *   "Riftbound <Type>: <FullName>. <Ability text with [S] etc. preserved>"
 * Extract the trailing ability.
 *
 * Card names can contain periods ("Dr. Mundo, Expert", "B.F. Sword"), so the
 * first "." is not reliably the end of the name. When the full name is known
 * we skip past it before cutting at the next period; the alt sometimes carries
 * a subtitle the grid anchor lacks ("Dr. Mundo" vs "Dr. Mundo, Expert"), which
 * that next-period cut also absorbs.
 */
export function extractAbilityFromAlt(
  alt: string | null,
  fullName?: string | null,
): string | null {
  if (!alt) return null;
  let body = /^Riftbound\s+[^:]+:\s*(.*)$/s.exec(alt)?.[1];
  if (body === undefined) return null;
  const name = fullName?.trim();
  if (name && body.startsWith(name)) body = body.slice(name.length);
  const ability = /^.*?\.\s*(.*)$/s.exec(body)?.[1]?.trim();
  return ability && ability.length > 0 ? ability : null;
}

/** The primary card types an image alt can name (supertypes are panel-only). */
const ALT_CARD_TYPES = new Set([
  'Unit',
  'Spell',
  'Gear',
  'Rune',
  'Legend',
  'Battlefield',
]);

/**
 * "Riftbound Spell: Fanfare. …" → ["Spell"].
 * "Riftbound Unit, Gear: Patched Porobot. …" → ["Unit", "Gear"].
 * Anything that isn't a known primary type ("Riftbound None: XP Tracker",
 * "Riftbound : Buff") yields [] so the panel stays authoritative.
 */
export function extractCardTypesFromAlt(alt: string | null): string[] {
  if (!alt) return [];
  const raw = /^Riftbound\s+([^:]+):/.exec(alt)?.[1] ?? '';
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter((t) => ALT_CARD_TYPES.has(t));
}

/**
 * Pick the card type labels, cross-checking the "Card Type" panel against the
 * type printed in the image alt.
 *
 * The panel is normally richer (["Unit","Champion"], ["Gear","Token"]) and is
 * kept as-is whenever it agrees with the alt. But freshly released sets ship
 * with panel rows that are empty or plainly wrong — Radiance launched with
 * "Supernova" (Deal 10 to a unit. Draw 2.) listed as a Unit — while the alt
 * carries the printed type. When the two disagree, trust the alt.
 *
 * Returns the `panel` array itself when it is kept, so callers can detect an
 * override by identity.
 */
export function resolveCardTypeLabels(
  panel: string[],
  altTypes: string[],
): string[] {
  if (altTypes.length === 0) return panel;
  if (altTypes.some((t) => panel.includes(t))) return panel;
  return altTypes;
}

/** `[NO TEXT]` → null; empty → null; else the text as-is. */
export function normalizeAbility(text: string | null | undefined): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed === '[NO TEXT]') return null;
  return trimmed;
}

/**
 * Some cards render tags as one comma-separated <p> ("Yordle, Ionia"),
 * others as multiple <p>. Normalize to a flat array either way.
 */
export function splitTags(values: string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    for (const piece of v.split(',')) {
      const p = piece.trim();
      if (p) out.push(p);
    }
  }
  return out;
}

/**
 * Normalize the <p> texts under the "Domain" label into a flat, de-duplicated
 * list, preserving frame order. Mirrors `splitTags` in tolerating a single
 * comma-separated <p> in case the panel markup ever changes.
 */
export function splitDomains(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    for (const piece of v.split(',')) {
      const p = piece.trim();
      if (!p || seen.has(p)) continue;
      seen.add(p);
      out.push(p);
    }
  }
  return out;
}

/** "Ahri, Inquisitive" → "Ahri". "Fury Rune" → "Fury Rune". */
export function extractName(full: string): string {
  const comma = full.indexOf(',');
  if (comma < 0) return full.trim();
  return full.slice(0, comma).trim();
}

/** "Ahri, Inquisitive" → "Inquisitive". "Fury Rune" → undefined. */
export function extractSubtitle(full: string): string | undefined {
  const comma = full.indexOf(',');
  if (comma < 0) return undefined;
  const sub = full.slice(comma + 1).trim();
  return sub.length ? sub : undefined;
}

/**
 * The Riftbound CMS ships images with a resize query string
 * (`?accountingTag=RB&auto=format&fit=fill&q=80&w=444`) that caps them at
 * 444px wide. The underlying file is the full 744×1039 render, so strip
 * everything after the `?` to keep the original resolution.
 */
export function stripImageQuery(url: string | null | undefined): string | null {
  if (!url) return null;
  const q = url.indexOf('?');
  return q >= 0 ? url.slice(0, q) : url;
}

function parseInteger(value: string | undefined): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^-?\d+$/.test(trimmed)) return null;
  return parseInt(trimmed, 10);
}
