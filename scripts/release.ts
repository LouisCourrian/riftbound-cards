/**
 * Publish a dated GitHub release with the canonical data assets.
 *
 * Version scheme: `v<YYYY-MM-DD>` (UTC), one release per day. If a release
 * with that tag already exists, the run fails so we don't accidentally
 * overwrite yesterday's — pass `--force` to replace it.
 *
 * Assets attached:
 *   - data/exports/cards.json
 *   - data/exports/cards.csv
 *   - data/riftbound.db
 *   - data/exports/promos.json and promos.csv, when they were built
 *
 * Release notes are auto-generated from `data/normalized/changes.json`
 * (produced by the last `db:seed`) so consumers see the delta since the
 * previous release.
 *
 * Requires the GitHub CLI (`gh`) to be installed and authenticated
 * (`gh auth login`).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PromoChanges } from '../src/promos/match-promos.js';

const PROJECT_ROOT = process.cwd();
const FORCE = process.argv.includes('--force');

const ASSETS = [
  'data/exports/cards.json',
  'data/exports/cards.csv',
  'data/riftbound.db',
];

/** Built from a second source: a release goes out without them if it failed. */
const PROMO_ASSETS = ['data/exports/promos.json', 'data/exports/promos.csv'];

function today(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function ensureExists(rel: string): string {
  const full = path.resolve(PROJECT_ROOT, rel);
  if (!fs.existsSync(full)) {
    console.error(
      `Missing asset: ${rel}\n` +
        'Run `npm run update` first to generate the export bundle.',
    );
    process.exit(1);
  }
  return full;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readChanges(): {
  counts?: {
    total: number;
    new: number;
    changed: number;
    unchanged: number;
    missing: number;
    returned: number;
  };
  new?: Array<{ cardCode: string | null; name: string }>;
  changed?: Array<{ cardCode: string | null; name: string; diff: Array<{ key: string }> }>;
  missing?: Array<{ cardCode: string | null; name: string }>;
  returned?: Array<{ cardCode: string; name: string }>;
} | null {
  try {
    const buf = fs.readFileSync(
      path.resolve(PROJECT_ROOT, 'data/normalized/changes.json'),
      'utf8',
    );
    return JSON.parse(buf);
  } catch {
    return null;
  }
}

function readPromoChanges(): PromoChanges | null {
  const file = path.resolve(PROJECT_ROOT, 'data/normalized/promo-changes.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as PromoChanges;
}

function promoNotes(changes: PromoChanges): string[] {
  const c = changes.counts;
  const lines = [
    '## Promos and other printings outside the gallery',
    '',
    `- **Total**: ${c.total}`,
    `- **New**: ${c.new}`,
    `- **Changed**: ${c.changed}`,
    `- **Missing**: ${c.missing}`,
    '',
  ];
  for (const p of changes.new.slice(0, 25)) {
    lines.push(`- \`${p.promoCode}\` — ${p.name}`);
  }
  if (changes.new.length > 25) {
    lines.push(`- …and ${changes.new.length - 25} more.`);
  }
  if (changes.new.length > 0) lines.push('');
  return lines;
}

// Node ≥ 20 refuses to spawn `.cmd` files directly (CVE-2024-27980); passing
// the bare `gh` name works because Node resolves it against PATH/PATHEXT and
// launches the shim itself. Avoid `shell: true` — it disables arg escaping
// on Windows, which mangles anything with spaces (like release titles).
function ghExists(tag: string): boolean {
  const res = spawnSync('gh', ['release', 'view', tag], { encoding: 'utf8' });
  return res.status === 0;
}

function ghRun(args: string[]): void {
  const display = args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
  console.log(`> gh ${display}`);
  const res = spawnSync('gh', args, { stdio: 'inherit' });
  if (res.error) {
    console.error(`gh failed to launch: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`gh exited with status ${res.status}`);
    process.exit(res.status ?? 1);
  }
}

function buildNotes(
  version: string,
  changes: ReturnType<typeof readChanges>,
  assets: string[],
): string {
  const lines: string[] = [];
  lines.push(`# Riftbound cards ${version}`);
  lines.push('');
  lines.push(
    'Snapshot of every card in the Riftbound Card Gallery plus every ' +
      'errata published on the Rules Hub, as of the release date.',
  );
  lines.push('');

  if (changes?.counts) {
    const c = changes.counts;
    lines.push('## Changes since the previous seed');
    lines.push('');
    lines.push(`- **Total cards**: ${c.total}`);
    lines.push(`- **New**: ${c.new}`);
    lines.push(`- **Changed**: ${c.changed}`);
    lines.push(`- **Missing (in DB, absent from latest scrape)**: ${c.missing}`);
    lines.push(`- **Back (absent from the last release)**: ${c.returned}`);
    lines.push('');
    const news = changes.new ?? [];
    if (news.length > 0) {
      lines.push('### New cards');
      lines.push('');
      for (const n of news.slice(0, 25)) {
        lines.push(`- \`${n.cardCode ?? '?'}\` — ${n.name}`);
      }
      if (news.length > 25) lines.push(`- …and ${news.length - 25} more.`);
      lines.push('');
    }
    const chg = changes.changed ?? [];
    if (chg.length > 0) {
      lines.push('### Changed cards');
      lines.push('');
      for (const c2 of chg.slice(0, 25)) {
        const keys = c2.diff.map((d) => d.key).join(', ');
        lines.push(`- \`${c2.cardCode ?? '?'}\` — ${c2.name}: ${keys}`);
      }
      if (chg.length > 25) lines.push(`- …and ${chg.length - 25} more.`);
      lines.push('');
    }
    const back = changes.returned ?? [];
    if (back.length > 0) {
      lines.push('### Cards that are back');
      lines.push('');
      for (const b of back.slice(0, 25)) {
        lines.push(`- \`${b.cardCode}\` — ${b.name}`);
      }
      if (back.length > 25) lines.push(`- …and ${back.length - 25} more.`);
      lines.push('');
    }
    const mis = changes.missing ?? [];
    if (mis.length > 0) {
      lines.push('### Missing cards (kept in DB, review recommended)');
      lines.push('');
      for (const m of mis.slice(0, 25)) {
        lines.push(`- \`${m.cardCode ?? '?'}\` — ${m.name}`);
      }
      if (mis.length > 25) lines.push(`- …and ${mis.length - 25} more.`);
      lines.push('');
    }
  } else {
    lines.push('First release — no prior state to diff against.');
    lines.push('');
  }

  const promoChanges = readPromoChanges();
  if (promoChanges) lines.push(...promoNotes(promoChanges));

  lines.push('## Assets');
  lines.push('');
  for (const rel of assets) {
    const size = humanSize(fs.statSync(path.resolve(PROJECT_ROOT, rel)).size);
    lines.push(`- \`${path.basename(rel)}\` — ${size}`);
  }
  lines.push('');
  lines.push('## Legal');
  lines.push('');
  lines.push(
    'Card data (names, ability text, artwork URLs, set names, artist ' +
      "credits) is © Riot Games. Redistributed under Riot's ",
  );
  lines.push(
    '[Legal Jibber Jabber](https://www.riotgames.com/en/legal) fan-content ' +
      'policy and the ',
  );
  lines.push(
    '[Riftbound TCG Digital Tools Policy](https://x.com/playriftbound/status/1948792879201370296) ' +
      'for non-commercial community use. Not affiliated with Riot Games.',
  );
  lines.push('');

  return lines.join('\n');
}

function main(): void {
  const date = today();
  const tag = `v${date}`;
  const title = `Riftbound cards ${date}`;

  const assets = [
    ...ASSETS,
    ...PROMO_ASSETS.filter((rel) => fs.existsSync(path.resolve(PROJECT_ROOT, rel))),
  ];
  const assetPaths = assets.map(ensureExists);

  if (ghExists(tag)) {
    if (!FORCE) {
      console.error(
        `Release ${tag} already exists. Re-run with --force to replace it.`,
      );
      process.exit(1);
    }
    console.log(`Deleting existing release ${tag} (--force)…`);
    ghRun(['release', 'delete', tag, '--yes', '--cleanup-tag']);
  }

  const changes = readChanges();
  const notes = buildNotes(tag, changes, assets);
  const notesFile = path.resolve(PROJECT_ROOT, `data/release-notes-${tag}.md`);
  fs.writeFileSync(notesFile, notes, 'utf8');
  console.log(
    `Release notes written to ${path.relative(PROJECT_ROOT, notesFile)}`,
  );

  ghRun([
    'release',
    'create',
    tag,
    '--title',
    title,
    '--notes-file',
    notesFile,
    ...assetPaths,
  ]);

  console.log(`\nPublished ${tag}.`);
}

main();
