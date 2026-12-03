# Derive

Derive turns a natural-language brief into a dataset you can inspect and use to train your own model. Describe what each row should contain, which sources are acceptable, and how many records you need. Derive finds existing data, gathers evidence for missing fields, and exports the records with their sources and a build manifest.

Finding the data is often the hardest part of training a specialised model. The records may be spread across publishers, or the measurements you need may have never been joined before. Derive makes those joins and source decisions visible so you can check what went into the dataset before you use it.

## Run locally

Use Python 3.11 or newer. The two local servers use the Python standard library and serve the frontend directly, so there is no package install or frontend build for the quickstart.

```sh
git clone https://github.com/Ollies-Github/Arctic-Express.git
cd Arctic-Express
python3 app.py
```

Open [Derive](http://127.0.0.1:8765/). Enter the following brief, set **Maximum rows** to **8**, and select **Run build**. This example uses bundled public data and needs no API keys.

> Join Rovaniemi train arrivals with station metadata.

Open **Build** and select a node in the build map to see the join and its sources. Then open **Dataset** to inspect the records and download a sample. Use **Library** to reopen a dataset or continue a saved session.

The CLI can run the same example and prints the path to the full local export.

```sh
python3 dataset_builder.py 'Join Rovaniemi train arrivals with station metadata.' \
  --rows 8 --keenable-budget 0 --claude-budget 0
```

### Configure live builds

Set `ANTHROPIC_API_KEY` in the server environment and restart Derive to run custom briefs. `KEENABLE_API_KEY` enables authenticated search and fetch. Without a Keenable key, Derive uses the public endpoints. For the workspace server, you can also put these values in an ignored `.env` file at the repository root.

```dotenv
ANTHROPIC_API_KEY=your_anthropic_key
KEENABLE_API_KEY=your_keenable_key
```

When running the standalone builder, set the keys in the shell environment. The builder also reads `~/.config/arctic-express/anthropic-key` and `~/.config/arctic-express/keenable-key`. The workspace binds to `127.0.0.1` and accepts `--port` if port 8765 is already in use.

Derive sends the brief and selected evidence to Anthropic. Live discovery also sends search queries and requested URLs to Keenable. Use public research briefs and keep patient records and other confidential material out of them. Model training happens in your own workflow after export.

## What happens during a build

1. **Plan the records.** Derive identifies what a row represents, which fields and units are required, and how to match records when the brief needs a join.
2. **Find evidence.** The worker can import existing Hugging Face datasets and preserve their original values and references. Keenable search and page fetch supply evidence when data is spread across the public web or a required field is missing.
3. **Extract and join.** Claude proposes mappings and extracts structured rows. The worker applies supported conversions and joins records on fields such as station code, country code, or observation date.
4. **Validate and export.** The worker checks required fields, source evidence, duplicates, and applicable dates and units. It leaves unsupported optional values empty and rejects rows when required evidence is missing. The build map shows source activity, decisions, and validation results as the build runs.

The row limit is a maximum. An export can be smaller if the available evidence or the API budget runs out. The default estimated caps per build are **$10 for Keenable** and **$1 for Claude**. The CLI flags in the quickstart can lower either cap. Usage estimates and Creem checkout prices are tracked independently.

### Files and provenance

Builds are written to `outputs/<build-id>/`.

| File | Contents |
| --- | --- |
| `dataset.jsonl` | One JSON record per line, with its source reference and field-level provenance where available. |
| `manifest.json` | The brief, source list, row counts, provider usage, and stop reason. Build-specific metadata records the join or date basis when available. |
| `dataset.zip` | For image builds, the JSONL, manifest, and actual image files. Image records carry source and licence metadata. |
| `workflow.json` | The build-map events saved by the workspace server. |

Use the [builder guide](DATASET_BUILDER.md) for more on provider budgets, source receipts, image datasets, and supported joins.

## Examples to try

| Brief or task | What to inspect |
| --- | --- |
| Join Alabama air quality with asthma prevalence in 2022. | A bundled EPA and CDC join that retains the county FIPS code and the 2022 observation year. |
| Join Haxby fMRI volumes with stimulus events. Then ask “Only faces.” | Bundled acquisition windows matched to stimulus timings. The follow-up filters the same dataset. |
| Combine grade school maths word problems with answers from `openai/gsm8k` and `ChilleD/SVAMP`. | A live import from two existing datasets. Inspect the mapped question and answer fields and the original dataset references. |
| Compare public discussion of a product before and after a dated advert, with each item’s publication date and source URL. | A live historical brief. Inspect the search dates and the evidence for each dated entry. |

## Keenable, Creem, and agent workflows

- **Time Machine.** For historical briefs, the orchestrator can pass an as-of date to Keenable search. This supports before-and-after datasets. Each row’s event or publication date still needs evidence of its own.
- **Monitor.** For an explicit monitoring request, the orchestrator can register a standing source search using an installed, authenticated Keenable CLI. A successful registration is recorded in the manifest. Scheduled rebuilds and delivery of fresh exports to subscribers are planned.
- **Creem sandbox checkout.** The browser provides a free sample and unlocks the full download after payment verification. Set `CREEM_TEST_API_KEY` and `CREEM_TEST_PRODUCT_ID` for a one-time USD test product. Set `CREEM_TEST_WEBHOOK_SECRET` if a reachable setup receives signed callbacks. The current export subtotal is **$1.00** plus **$0.10 per 10,000 recorded Claude tokens** and **$0.25 per MiB** of the download, rounded up to the nearest cent. The monthly billing preview quotes 25% of that subtotal, subject to the checkout minimum.
- **Dataset Shop.** Browse samples of the versioned Rovaniemi rail and New York Harbor water-level datasets. Creem delivers the purchased ZIP through its receipt or customer portal once the sandbox listings have been provisioned. The [shop setup](DATASET_BUILDER.md#dataset-shop) covers provisioning.
- **Agent access.** The local HTTP API supports requesting a build, inspecting its sample, creating checkout, and checking the order. The proposed MCP workflow packages those steps so an agent can inspect a sample against the researcher’s brief before buying and handing off the full export.

### Local HTTP API

Start `app.py` before using these routes. The build endpoint streams one JSON event per line and returns the build ID in the final `complete` event.

```sh
curl -sS -N http://127.0.0.1:8765/build \
  -H 'Content-Type: application/json' \
  -d '{"brief":"Join Rovaniemi train arrivals with station metadata.","rows":8}'
```

| Route | Purpose |
| --- | --- |
| `POST /build` | Submit a `brief`, a maximum `rows` count, and optionally a `previous_build_id`. |
| `GET /builds/<build-id>` | Inspect the preview, sources, workflow, and checkout quote. |
| `GET /download/<build-id>/preview.jsonl` | Download the free row sample. Use `preview.zip` for an image sample. |
| `POST /creem/checkout` | Start sandbox checkout for the supplied `build_id`. |
| `GET /creem/order/<token>` | Check the status of the order after checkout. |
| `GET /download/<build-id>/dataset.jsonl` | Download the full export after payment verification. Use `dataset.zip` for image builds. |

## Dataset Atlas

Dataset Atlas is the companion explorer for the bundled research collections. Use it to inspect records and joins, browse public MRI and fMRI volumes, and check publisher evidence. The retinal imaging example reviews the IDRiD publisher’s grading labels, lesion masks, and reuse terms, which are useful when shortlisting data for an eye disease classifier.

```sh
python3 explorer/server.py
```

Open [Dataset Atlas](http://127.0.0.1:8731/). Saved collections, volume previews, and local CSV joins work offline. For live chat, set `ANTHROPIC_API_KEY` in the Atlas server environment. The [Atlas guide](explorer/README.md) lists the original research sources and explains how to verify an individual join.

## Repository map and tests

| Path | Role |
| --- | --- |
| [app.py](app.py) and [web/](web/) | Local workspace, build map, library, and shop interface. |
| [dataset_builder.py](dataset_builder.py) and [orchestrator.py](orchestrator.py) | Build entry points, evidence gathering, validation, and export. |
| [atlas_recipes.py](atlas_recipes.py) and [explorer/](explorer/) | Bundled joins, public research collections, and Dataset Atlas. |
| [creem_billing.py](creem_billing.py) and [dataset_shop.py](dataset_shop.py) | Sandbox checkout, order verification, pricing, and versioned shop downloads. |

Run the workspace and Atlas test suites from the repository root.

```sh
python3 -m unittest discover
python3 -m unittest discover -s explorer
```
