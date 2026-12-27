# Running the pipeline

Everything you need to go from a fresh clone to a populated SQLite database
and JSON/CSV exports.

## Requirements

- **Node.js 20+** (developed against Node 24).
- **npm** (ships with Node).
- ~1 GB free disk for Playwright's Chromium download and the raw HTML
  snapshots.

## First-time install

```bash
git clone <your-fork>
cd riftbound-cards
npm install
npx playwright install chromium
cp .env.example .env
```

The `.env` file only holds `DATABASE_URL` (SQLite file path relative to
`prisma/schema.prisma`). The default puts the database at
`data/riftbound.db`.

## The scripts

Every step is a standalone npm script so you can debug in isolation.

| Script | What it does |
| --- | --- |
| `npm run discover` | One-shot inspection of the Card Gallery's network layer. Dumps every JSON response to `data/raw/network/` and a summary to `data/raw/network-report.json`. Useful the first time you touch the site to see if a machine-readable feed appeared. |
| `npm run scrape:gallery` | Opens every card in the gallery via hash navigation, extracts the modal fields, waits for the CDN image to load, writes `data/raw/gallery-cards.raw.json`. ~5 min for the current ~1 080 cards. |
| `npm run scrape:errata` | Walks the Rules Hub, follows every errata link, parses each page's DOM into a flat `data/raw/errata.raw.json`. |
| `npm run normalize` | Reads the two raw files + the manual CSV, produces `data/normalized/cards.normalized.json`, `card_errata.normalized.json` and a `review-needed.json` for anything worth a human look. |
| `npm run validate` | Sanity checks on the normalised data. Fails non-zero if a card has no name, no card_type, duplicate `card_code`, etc. Writes `data/normalized/validation-report.json`. |
| `npm run db:push` | `prisma db push` — sync the schema to SQLite. Only needed on first install and after editing `prisma/schema.prisma`. |
| `npm run db:seed` | Loads the normalised JSON into SQLite. Incremental: skips unchanged rows, writes a `data/normalized/changes.json` changelog. |
| `npm run export` | Writes `data/exports/cards.json`, `cards.csv`, `card_errata.csv`. |
| `npm run promos` | `fetch:promos` then `build:promos`: downloads the promo catalogue (~30 requests, a few seconds), matches it with the cards in the database, writes `data/exports/promos.json` and `promos.csv`. |
| `npm run update` | The whole pipeline in one line: `scrape:gallery → scrape:errata → normalize → validate → db:seed → export → promos`. |
| `npm test` | Runs the Vitest suite. |

## Typical first-run

```bash
npm install
npx playwright install chromium
cp .env.example .env
npm run db:push                       # create the SQLite file + schema
npm run scrape:gallery                # ~5 min
npm run scrape:errata                 # ~30 s
npm run normalize
npm run validate
npm run db:seed
npm run export
```

or, once you know it works:

```bash
npm run db:push
npm run update
```

## Updating when new cards drop

```bash
npm run update
```

Re-scrapes the gallery + errata, diffs against the current DB, and prints
something like:

```
Cards: +12 new, ~3 changed, =1068 unchanged, -0 missing
  Sample changes:
    ogn-108-298 — Ryze, Rune Mage: abilityCorrected, abilityEffective, hasErrata
```

Full per-field diff lands in `data/normalized/changes.json`. If a card that
was in the DB isn't in the latest scrape (say a set was rotated), it's
**flagged, not deleted** — you decide what to do.

### Cards the gallery hides behind a duplicate

The gallery sometimes lists a card twice and skips another one of the same
name (the four Jax cards, for days in December 2026). The scraper writes the
duplicates to `data/raw/gallery-extra-copies.json`, and `normalize` puts the
skipped card back from the database, as last seen. `review-needed.json` then
says `card-restored`, or `card-hidden-by-duplicate` when it cannot tell which
card was skipped. A card that disappears without a duplicate stays missing.

If you edit `prisma/schema.prisma`, run `npm run db:push` before `npm run
db:seed` (or before `npm run update`).

## Errata sources

Two sources are merged at `normalize` time:

- **`data/manual/card_errata.csv`** — hand-maintained. Header:
  ```
  errata_code,card_name,set_code,card_set,card_number,original,corrected,effective_date,source_url
  ```
  Only `card_name` and `corrected` are strictly required. Empty rows are
  ignored.
- **`data/raw/errata.raw.json`** — output of `scrape:errata`, which walks
  <https://playriftbound.com/en-us/rules-hub/> and parses the three
  layouts (Origins, Spiritforged, Unleashed).

**On a collision (same `<cardSet>||<cardName>`) the manual CSV always wins.**
Use that to fix any errata the scraper mis-attributes — for example the
official "Leblanc, Deceiver" errata whose subtitle doesn't match any card
currently in the gallery.

## Promos

`npm run promos` lists the printings the gallery does not show, from
TCGplayer's catalogue through <https://tcgcsv.com>. TCGCSV asks for **at most
one sync per 24 hours**: once downloaded, work on the matching with
`npm run build:promos` alone.

- Gallery cards are read from the SQLite database, not from the latest scrape:
  the database keeps a card the gallery loses for a day, which would otherwise
  show up as a promo. Run `db:seed` first.
- `data/normalized/promo-review-needed.json` lists what a human should look at:
  - `unknown-group`: a new catalogue group, left out. If it only holds promos,
    add its abbreviation to `PROMO_GROUPS` in `src/promos/match-promos.ts`. An
    upcoming set needs nothing: it is picked up once the gallery has it.
  - `no-base-card`: no gallery card has that number or that name.
  - `same-number-other-name`: the catalogue gives it another card's number. The
    name decides, `cardNumber` keeps what the catalogue says.
- Nothing is written when a check fails (duplicate, link to an unknown card,
  more than 10 % of the list gone): the previous files stay.

## Mirroring to Hugging Face

The same three formats are mirrored to
<https://huggingface.co/datasets/Wysme/riftbound-cards> so they're loadable
in one line from any Python notebook.

```bash
npm run publish:hf
```

Prerequisites:

1. A write-scope token from <https://huggingface.co/settings/tokens>.
2. Put it in `.env` (git-ignored):

   ```
   HF_TOKEN=hf_your_token_here
   ```

   In CI, expose it as a `HF_TOKEN` secret.

3. If you're publishing to a different dataset than the default, override the
   target: `HF_DATASET=your-user/your-dataset`.

The script uploads `cards.json`, `cards.csv`, `card_errata.csv`,
`riftbound.db` and the two promo files when they exist, plus a `README.md`
dataset card that includes the YAML
frontmatter Data Studio needs (license, tags, default `train` split pointing
at `cards.csv`) and the legal notice.

## Hand-checked corrections

`data/manual/card_corrections.csv` fixes gallery data that contradicts the
printed card. It is not for rewordings: those go in `card_errata.csv`. Header:

```
card_code,field,expected,corrected,source_url,verified_on,note
```

- `field` is `energy` (a number), `tags` (a `;`-separated list) or `ability`
  (a fragment of the text, which must occur exactly once).
- `expected` is the wrong value the gallery holds today. When the gallery no
  longer says that, the row is skipped and reported in `review-needed.json`
  as `correction-not-applied`: an upstream fix is never overwritten.
- `source_url` is the image of that very printing. One row per printing.
- When a corrected `ability` also has an official erratum that repeats the wrong
  symbol, add the erratum to `card_errata.csv` too, with the printed symbol:
  the erratum's text is the one in force. The Boss is the example: its erratum
  article writes `[C]` even where it quotes the old text, which prints `[A]`.

## Fully automated updates (GitHub Actions)

[`.github/workflows/daily-update.yml`](../.github/workflows/daily-update.yml)
runs the whole pipeline unattended:

- **Cron**: every day at 06:00 UTC
- **Manual trigger**: Actions tab → "Daily update" → **Run workflow**
- Downloads the previous SQLite from the latest GitHub release so the seed
  step can compute a real diff (new / changed / missing) instead of always
  seeing everything as new.
- Publishes both the GitHub release and the Hugging Face snapshot **only
  when something changed** (skips quiet days entirely). A card that the last
  release lacked and that is back counts as a change (`returned`).
- Builds the promo list in a step of its own. If the promo catalogue is down,
  the step shows as failed, and the official cards are published with the
  previous promo files.
- Fails safely if the scrape returns fewer than 500 cards — signal that
  the site's DOM probably changed.

Required repository secrets:

| Secret | Purpose |
| --- | --- |
| `HF_TOKEN` | Write-scope Hugging Face token, used by `npm run publish:hf`. |
| `GITHUB_TOKEN` | Provided automatically by Actions — used by `npm run release` to create the tag. |

Set the HF token with `gh secret set HF_TOKEN`.

## Publishing a release

Each snapshot is published to GitHub as a dated release. The version is
always `v<YYYY-MM-DD>` (UTC) so consumers can pin to a specific date.

```bash
npm run update    # scrape → normalize → seed → export
npm run release   # publish v<YYYY-MM-DD> with cards.json, cards.csv, riftbound.db
```

The `release` script:

- picks today's date as the tag,
- refuses to run if that tag already exists (pass `--force` to replace),
- auto-generates release notes from `data/normalized/changes.json`
  (delta since the previous seed — new / changed / missing / returned cards),
- calls `gh release create` with the assets attached, promo files included
  when they exist.

Prerequisites: the [GitHub CLI](https://cli.github.com/) installed and
authenticated (`gh auth login`), and the current repo linked to a GitHub
remote (`gh repo create` or `git remote add origin …`).

## Directory reference

```
data/
├─ raw/
│  ├─ network/                     # every JSON captured by `discover`
│  ├─ screenshots/                 # only populated when a modal fails to parse
│  ├─ gallery-cards.raw.json       # output of scrape:gallery
│  ├─ gallery-extra-copies.json    # cards the gallery listed more than once
│  ├─ errata.raw.json              # output of scrape:errata
│  ├─ promo-catalog.raw.json       # output of fetch:promos
│  └─ network-report.json          # summary from `discover`
├─ manual/
│  ├─ card_errata.csv              # you edit this; git-tracked
│  └─ card_corrections.csv         # gallery values the printed card contradicts; git-tracked
├─ normalized/
│  ├─ cards.normalized.json        # normalised cards + errata applied
│  ├─ card_errata.normalized.json  # merged errata (scraped + manual)
│  ├─ review-needed.json           # things a human should look at
│  ├─ validation-report.json       # output of `validate`
│  ├─ changes.json                 # last-seed's diff report
│  ├─ promo-changes.json           # promos new / changed / missing
│  └─ promo-review-needed.json     # promos a human should look at
├─ exports/
│  ├─ cards.json                   # arrays stay arrays
│  ├─ cards.csv                    # arrays serialized as JSON strings
│  ├─ card_errata.csv
│  ├─ promos.json                  # printings the gallery does not show
│  └─ promos.csv
└─ riftbound.db                    # SQLite (created by `db:push`)
```

Every directory except `data/manual/` is git-ignored so you can safely
delete anything under `data/raw/`, `data/normalized/` or `data/exports/`
and rebuild it from the pipeline.

## Troubleshooting

- **`page.evaluate: ReferenceError: __name is not defined`** — you edited a
  Playwright script but removed the `__name` shim at the top of the scraper.
  It exists because `tsx`/esbuild wraps inner arrows with a helper that
  isn't defined in the browser context. Restore the `addInitScript` call.
- **All `imageUrl` values are `data:image/svg+xml,...`** — the modal parser
  isn't waiting for the CDN image to resolve. Check that the second
  `waitForFunction` block in `src/scrape/modal-parser.ts` is still there.
- **"Grid did not visibly grow after selecting 'All Sets'"** — the Set
  filter click didn't take. Check that `data-testid="card-sets-radio-group-item-all"`
  still exists on the page and adjust `selectAllSets` in
  `src/scrape/gallery.scraper.ts` if the SPA changed.
- **`review-needed.json` keeps growing across runs** — the merge in
  `build-normalized-cards.ts` should only preserve scraper screenshot
  entries. Everything else is regenerated per run.
