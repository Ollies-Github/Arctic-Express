# Dataset Builder

Turn a brief into a dataset with the records and their provenance. The browser
shows existing dataset imports, Claude review, and any web research needed
to fill gaps. After an export, send a follow-up such as “Make it 20 rows” or
“Only negative examples” to refine that dataset.

## Run locally

Use Python 3.11 or later. Set `ANTHROPIC_API_KEY` and optionally
`KEENABLE_API_KEY` in the server environment. On this Mac the app also accepts
the owner-only files `~/.config/arctic-express/anthropic-key` and
`~/.config/arctic-express/keenable-key`. Keenable uses its public endpoints
if a key is absent.

```sh
python3 app.py
```

Open [Derive](http://127.0.0.1:8765), enter a dataset brief, and set the row limit.
The workspace progresses through separate Plan, Build, and Dataset views. The
build map adds stages as they run. Each node shows a short summary. Select a
node to open its details and sources inside the tree. Dataset shows the preview, export controls, distinct
source URLs seen, and nonblank lines parsed from unstructured source text.
Repeated reads of the same text from a source count once. Structured rows and
images contribute to source coverage only.
Open Library to resume a saved session or view an earlier dataset.
Each successful build writes `dataset.jsonl` and `manifest.json` under a new
directory in `outputs/`. The row target can be up to 100,000. Large builds
search and generate in batches, write rows to disk as they pass validation,
and show the first 30 in the browser. Results can be smaller if evidence
runs out or either estimated API budget is reached.
Fields that are null in every record are removed before export.

Country comparisons can join a reported national measure to WHO's 2021 road death
counts and FAO's long-run precipitation series. Derive searches for the measure
by country, checks its source, units and reporting period, and joins by ISO3.
If a publisher API is unavailable, the build identifies the dated indicator
snapshot it used. The output shows how many countries had evidence for all three measures.

An image brief produces a `dataset.zip` with the actual photos in `images/`,
alongside JSONL labels and a manifest. The worker combines reusable photographs
from Wikimedia Commons and Openverse and Claude checks the pixels for the
requested classes. Each image record includes its source, license, creator,
dimensions, and SHA-256 hash.

Creem unlocks the full export after payment verification. Configure a one-time
USD test product using `CREEM_TEST_API_KEY` and `CREEM_TEST_PRODUCT_ID`. The subtotal
starts at $1.00, adds $0.10 per 10,000 recorded Claude input and output tokens
and $0.25 per MiB of the downloadable file, then rounds up to the nearest cent.
Creem calculates tax at checkout.

The monthly subscription costs 25% of the one-time export subtotal, rounded to the nearest
cent with half cents rounded up. Creem handles checkout and confirmation in its sandbox.
For monthly rates between $0.50 and $0.99, a permanent discount on the recurring
product preserves the quoted rate. The app displays rates below Creem’s $0.50
checkout minimum and disables monthly checkout for those rates.
The subscription is a billing preview. Automatic refresh is reserved for a
future release.

## Dataset Shop

The shop packages the tracked public rail and water-level snapshots as
versioned ZIPs containing JSONL and a source manifest. Custom build exports
stay in the workspace. Each shop page shows sample rows and uses the price of
the matching Creem product.

Run `python3 scripts/provision_shop.py` with a Creem test API key to attach the
verified ZIPs to the sandbox products. The script reuses matching releases and
refuses live credentials. Creem delivers the files through its purchase
receipt and customer portal. Set `CREEM_STOREFRONT_URL` to show a link to an
enabled Creem storefront.

The one-time products use Creem's native file delivery. Agentic Marketplace
discovery requires Creem seller approval and review of each listing in the
Marketplace dashboard.

The same build runs from the terminal.

```sh
python3 dataset_builder.py 'Combine grade school math word problems with answers from openai/gsm8k and ChilleD/SVAMP.' --rows 8
```

## Data and API budget

The worker first looks for compatible, reusable datasets through the Hugging
Face Hub and Dataset Viewer APIs. It reads native field values, interleaves
matching sources, and preserves each record's license and dataset reference.
Claude checks candidate batches against the brief and proposes a field mapping
before records are copied into the export. It can select subsets, rename or
combine columns, and request supported unit conversions. The worker applies
those operations to the original values. If compatible data is still missing,
Keenable searches the public web and Claude extracts structured records.

Claude first turns the original brief into a list of required fields and
acceptable sources. When existing data lacks a required field, Keenable finds
additional sources. Claude reasons over the product or entity match, and the
worker copies verified values into the record with a citation for each added
field. Only records that meet the field requirements count toward the target.
The manifest records the requirements, missing-field counts, and provider
calls for research.

Energy-drink caffeine requests read published product catalogs and export
product, serving size, milligrams per serving, and milligrams per 100 mL.
The source coverage is recorded in the manifest.

Generation can request up to 96 rows per Claude call when enough distinct
evidence is available. Longer or date-comparison answers use smaller batches.
Anything above 32 rows gets a separate source-grounding review in batches of
32. The worker shrinks the generation batch if it hits the output budget or
the larger batch has a high rejection rate.

For X sentiment tasks, rows hold a paraphrased text field, sentiment, and the
original post link. Source-linked paraphrases preserve the expressed opinion
while respecting [X's restrictions on redistribution](https://docs.x.com/developer-terms/policy).
The worker reuses clearly attributed indexed post excerpts and fetches page
content when more evidence is needed.

GDAL comparisons use tagged publisher releases. Other dated comparisons use
sources published in the requested years. The manifest records the date basis.

The default orchestrator uses Sonnet 5.5, with Haiku 5.5 for extraction and review.
Each web build
has separate estimated caps of $10 for Keenable and $1 for Claude. Use
`--keenable-budget` and `--claude-budget` to lower those limits in CLI builds. The worker
checks the provider’s remaining estimated budget before each call. Estimates
use the standard Keenable search and fetch prices and the Claude token rates
defined in the worker. They can differ from provider billing.

Claude receives the brief and selected review fields or evidence. The exported
data retains the full imported fields. Validation checks dates, evidence
quotes, and duplicates. The manifest records the number of imported, reused,
and generated rows, Claude usage, estimated spend, and why the build stopped.

The fMRI, Alabama county and Rovaniemi example buttons use pinned Atlas data.
They work with both budgets set to zero. The exported manifest describes the
join and links to the source files. For the fMRI example, ask “only faces”
or “make it 10 rows” in the same conversation. Each row represents a volume
window and the events that overlap it. The scan acquisition date is unknown.
Provider usage reports the estimated spend. The manifest retains token usage.
You can phrase a snapshot join in either source order, for example “Can you
combine Haxby fMRI volumes and stimulus events?” After a build, ask “What
did it cost?” to see the saved usage. Library reopens earlier conversations and
datasets.

Keenable receipts count outgoing search and fetch calls and the number of URLs
requested. The build budget uses a standard-price estimate. For authenticated
calls the worker reads the provider's per-search or per-page USD receipt to
separate free allowance value from prepaid spend. Missing receipts stay
unconfirmed. The individual export contains no account balance or credentials.
