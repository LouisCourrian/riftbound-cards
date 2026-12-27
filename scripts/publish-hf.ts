/**
 * Publish the current data snapshot to the Hugging Face dataset
 * (default: Wysme/riftbound-cards).
 *
 * Uploads:
 *   - cards.json          — full corpus, arrays preserved as arrays
 *   - cards.csv           — same, arrays serialized as JSON strings
 *   - card_errata.csv     — merged errata list
 *   - riftbound.db        — Prisma-managed SQLite
 *   - promos.json / .csv  — printings outside the gallery, when built
 *   - README.md           — HF dataset card (auto-generated) with YAML
 *                           frontmatter so Data Studio picks up the license,
 *                           tags, and the default split path.
 *
 * Auth: needs a write-scope HF token in the HF_TOKEN env var. Get one from
 * https://huggingface.co/settings/tokens — store it either in `.env`
 * (git-ignored) or as a GitHub Actions secret.
 */

import 'dotenv/config';
import { uploadFiles } from '@huggingface/hub';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = process.cwd();
const REPO_NAME = process.env.HF_DATASET ?? 'Wysme/riftbound-cards';

const ASSETS: Array<{ local: string; remote: string }> = [
  { local: 'data/exports/cards.json', remote: 'cards.json' },
  { local: 'data/exports/cards.csv', remote: 'cards.csv' },
  { local: 'data/exports/card_errata.csv', remote: 'card_errata.csv' },
  { local: 'data/riftbound.db', remote: 'riftbound.db' },
];

/** Built from a second source: the snapshot goes out without them if it failed. */
const PROMO_ASSETS: typeof ASSETS = [
  { local: 'data/exports/promos.json', remote: 'promos.json' },
  { local: 'data/exports/promos.csv', remote: 'promos.csv' },
];

function today(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const PROMO_CONFIG = `  - config_name: promos
    data_files:
      - split: train
        path: promos.csv
`;
const PROMO_FILES = `| \`promos.csv\` / \`promos.json\` | Printings the gallery does not show: event and judge promos, bundle cards, oversized cards, double-sided tokens. \`base_card_code\` links each to its row in \`cards.csv\`. Listed from TCGplayer's catalogue through [TCGCSV](https://tcgcsv.com). |
`;

type Counts = {
  total: number;
  new: number;
  changed: number;
  unchanged: number;
  missing: number;
};

function readCounts(): Counts | null {
  try {
    const buf = fs.readFileSync(
      path.resolve(PROJECT_ROOT, 'data/normalized/changes.json'),
      'utf8',
    );
    return JSON.parse(buf).counts as Counts;
  } catch {
    return null;
  }
}

function buildDatasetCard(
  date: string,
  counts: Counts | null,
  withPromos: boolean,
): string {
  const y = date.slice(0, 4);
  return `---
license: other
license_name: riot-legal-jibber-jabber
license_link: https://www.riotgames.com/en/legal
pretty_name: Riftbound TCG Card Database
tags:
  - riftbound
  - tcg
  - trading-card-game
  - card-game
  - riot-games
  - league-of-legends
size_categories:
  - 1K<n<10K
task_categories:
  - other
configs:
  - config_name: default
    data_files:
      - split: train
        path: cards.csv
  - config_name: errata
    data_files:
      - split: train
        path: card_errata.csv
${withPromos ? PROMO_CONFIG : ''}---

# Riftbound TCG Card Database

Machine-readable snapshot of every card in
[Riftbound: The League of Legends TCG](https://playriftbound.com), auto-scraped
from the official Card Gallery and errata pages.

**Snapshot date**: ${date}
**Cards**: ${counts?.total ?? 'unknown'}

Source repo (scraper + pipeline): <https://github.com/LouisCourrian/riftbound-cards>
Every GitHub release publishes the same three formats as attached assets and
mirrors them here.

## Files

| File | What |
| --- | --- |
| \`cards.csv\` | Full corpus, one row per card. Array fields (\`card_type_labels\`, \`tags\`) are JSON strings. |
| \`cards.json\` | Same corpus, with arrays as real arrays. |
| \`card_errata.csv\` | Merged errata (auto-scraped + manual overrides). |
| \`riftbound.db\` | Prisma-managed SQLite with a \`cards\` and a \`card_errata\` table. |
${withPromos ? PROMO_FILES : ''}
## Quick start

Load the primary card list with the \`datasets\` library:

\`\`\`python
from datasets import load_dataset
ds = load_dataset("${REPO_NAME}", split="train")
print(ds[0])
# {'card_code': 'ven-r01', 'name': 'Fury Rune', 'domain': 'Fury', ...}
\`\`\`

Load the errata list:

\`\`\`python
errata = load_dataset("${REPO_NAME}", "errata", split="train")
\`\`\`

Query the SQLite directly (nicer for joins):

\`\`\`python
from huggingface_hub import hf_hub_download
import sqlite3, pandas as pd
path = hf_hub_download("${REPO_NAME}", "riftbound.db", repo_type="dataset")
con = sqlite3.connect(path)
pd.read_sql("SELECT name, domain, energy, might FROM cards WHERE card_type='Unit' AND domain='Calm'", con)
\`\`\`

## Schema

Notable columns on \`cards\`:

- \`card_code\`  — stable identifier (\`<setCode>-<cardNumber>\`, e.g. \`ven-sp2-006\`)
- \`name\` / \`subtitle\` / \`full_name\` — split for champions (\`Sona\` / \`Harmonious\` / \`Sona, Harmonious\`)
- \`card_type\` — primary type (\`Unit\`, \`Rune\`, \`Spell\`, \`Gear\`, \`Legend\`, \`Battlefield\`, \`Token\`)
- \`card_type_labels\` — every label displayed under **Card Type** (\`["Unit","Champion"]\`); JSON string in the CSV, real array in the JSON
- \`tags\` — creature type / faction tags; same shape as \`card_type_labels\`
- \`energy\`, \`power\`, \`might\` — integers or null
- \`domains\` — every domain symbol printed in the card frame; JSON string in the CSV/SQLite, real array in the JSON. Legends are usually bi-domain (\`["Fury","Chaos"]\`)
- \`domain\` — first entry of \`domains\`, kept as a plain string for consumers that expect a single value (\`Calm\`, \`Fury\`, \`Mind\`, \`Body\`, \`Chaos\`, \`Order\`, \`Colorless\`)
- \`ability_original\` — the printed text
- \`ability_corrected\` — the errata replacement (null when none applies)
- \`ability_effective\` — \`ability_corrected ?? ability_original\` (what you should treat as canonical)
- \`has_errata\` — boolean shortcut
- \`image_url\` — full-resolution CDN URL (query string stripped)
- \`source_url\` — deep-link into the Card Gallery

**Power's rune colour always equals the card's \`domain\`** — that's the
Riftbound rule, so no separate \`power_domain\` column is stored.

${
  counts
    ? `## Last diff

- **Total**: ${counts.total}
- **New**: ${counts.new}
- **Changed**: ${counts.changed}
- **Missing (kept in DB, absent from latest scrape)**: ${counts.missing}
`
    : ''
}
## Legal

Card data (names, subtitles, ability text, artwork URLs, set names, artist
credits) is © Riot Games. Redistributed here under Riot's
[Legal Jibber Jabber](https://www.riotgames.com/en/legal) fan-content policy
and the [Riftbound TCG Digital Tools Policy](https://x.com/playriftbound/status/1948792879201370296)
for non-commercial community use. Downstream users are responsible for their
own compliance with Riot's policy — in particular, do not build
gameplay-simulation clones or aggregate metagame data from this dataset.

This dataset is **not affiliated with, endorsed by, or sponsored by Riot Games**.
Riot may revoke the redistribution license at any time; if you're from Riot
and want a change, please open an issue on the source repo.

The scraper code itself is [MIT-licensed](https://github.com/LouisCourrian/riftbound-cards/blob/main/LICENSE).

_Snapshot published on ${date} by the auto-updater; the source repo is the canonical view._
`;
}

async function main(): Promise<void> {
  const token = process.env.HF_TOKEN;
  if (!token) {
    console.error(
      'HF_TOKEN env var is required.\n' +
        'Get a write-scope token at https://huggingface.co/settings/tokens ' +
        'and put it in `.env` (git-ignored) or export it in your shell.',
    );
    process.exit(1);
  }

  const promos = PROMO_ASSETS.filter((a) =>
    fs.existsSync(path.resolve(PROJECT_ROOT, a.local)),
  );
  const withPromos = promos.length === PROMO_ASSETS.length;
  const assets = withPromos ? [...ASSETS, ...promos] : ASSETS;

  // Verify all assets exist first — better to fail fast than half-upload.
  for (const a of assets) {
    const full = path.resolve(PROJECT_ROOT, a.local);
    if (!fs.existsSync(full)) {
      console.error(
        `Missing asset: ${a.local}\nRun \`npm run update\` first.`,
      );
      process.exit(1);
    }
  }

  const date = today();
  const counts = readCounts();
  const card = buildDatasetCard(date, counts, withPromos);

  // Assemble upload payload. `@huggingface/hub` expects Blob content.
  const files: Array<{ path: string; content: Blob }> = [];
  for (const a of assets) {
    const full = path.resolve(PROJECT_ROOT, a.local);
    const bytes = fs.readFileSync(full);
    console.log(
      `  ${a.remote.padEnd(24)} ${humanSize(bytes.length)}  (${a.local})`,
    );
    files.push({ path: a.remote, content: new Blob([bytes]) });
  }
  files.push({
    path: 'README.md',
    content: new Blob([Buffer.from(card, 'utf8')]),
  });
  console.log(`  ${'README.md'.padEnd(24)} ${humanSize(card.length)}  (generated)`);

  console.log(`\nUploading to https://huggingface.co/datasets/${REPO_NAME} …`);
  await uploadFiles({
    repo: { type: 'dataset', name: REPO_NAME },
    accessToken: token,
    commitTitle: `Snapshot ${date}`,
    commitDescription:
      counts && (counts.new || counts.changed || counts.missing)
        ? `+${counts.new} new, ~${counts.changed} changed, -${counts.missing} missing (${counts.total} total)`
        : `${counts?.total ?? 'unknown'} cards, no changes since last snapshot`,
    files,
  });

  console.log(
    `\nPublished. View: https://huggingface.co/datasets/${REPO_NAME}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
