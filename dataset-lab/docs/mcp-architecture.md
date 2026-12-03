# How a buyer uses Derive

A buyer can inspect data or purchase a prepared release from Codex. Model Context Protocol (MCP) lets Codex discover each server’s tools and call the one the buyer needs.

[![A buyer in Codex can explore sources, match records and inspect an edition through the hosted Arctic Dataset Lab. A second path uses the local Derive server to preview a release, complete Creem test checkout and receive a verified file.](./derive-workflow.svg)](./derive-workflow.svg)

**To explore data**, the hosted Arctic Dataset Lab matches records from saved publisher sources or two tables the buyer supplies. A match might depend on a shared identifier or an overlap in time. The buyer can inspect the resulting rows, their sources and the fingerprint of the complete edition.

**To buy a release**, the buyer uses the Derive MCP on the seller’s demo Mac. Its current offer is a fixed, ten-row Haxby download. The website also has its own checkout for [editions built in the browser](../app/api/builder/order/route.ts).

## What the buyer does in Codex

1. **“Show me a sample and the price.”** Derive’s `preview_dataset` reads the [local catalog](../../explorer/public/catalog.json) and returns one sample row, the full row count and a USD 5 test price.
2. **“I’d like this release.”** `buy_dataset` returns a Creem test checkout link and reuses it for the same demo ID. The buyer opens it and confirms on Creem.
3. **“Deliver my file.”** `execute_purchase` checks the order, product, amount and currency with Creem. A paid test order delivers `labelled-volumes.jsonl`. Derive verifies its SHA-256 fingerprint and reads the delivered rows.

## Scatter plot from the Derive download

Each dot below is one face picture appearing during the experiment. Its horizontal position is the time in seconds. Its vertical position identifies the MRI scan that was being recorded. Each short line spans that scan’s 2.5-second acquisition window.

[![Scatter plot of twelve face-picture onsets across ten MRI scans. Scan 021 contains onsets at 50 and 52 seconds. Scan 025 contains onsets at 60 and 62 seconds.](./derive-stimulus-scatter.svg)](./derive-stimulus-scatter.svg)

The file has **10 rows** because each row represents a scan. Scans 021 and 025 each contain two picture onsets, giving **12 presentations** across the ten rows. The plot describes stimulus timing for participant 1, run 01. [Haxby release 3.0.0](https://openneuro.org/datasets/ds000105/versions/3.0.0) · [Event onsets](https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/sub-1/func/sub-1_task-objectviewing_run-01_events.tsv) · [Scan timing](https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/task-objectviewing_bold.json)

## Hosted Atlas tool reference

ChatGPT Sites checks access to the hosted `POST /mcp` route. Codex uses `tools/list` to discover six read-only tools and `tools/call` to run one. The website builder and the hosted MCP use the same code to build editions.

| What you ask for | Which tool to use | What you get |
| --- | --- | --- |
| Find published datasets or inspect a candidate | `list_datasets`, `get_dataset_card` | Dataset IDs, publisher links, labels and limits |
| Check a proposed time range or label | `check_dataset_coverage` | A coverage assessment including missing evidence |
| Inspect labelled retinal images | `list_retinal_previews` | Paged image URLs, split, grade, index and archive provenance |
| Build from the bundled sources | `build_dataset` | Joined rows, filters, source references and edition hash |
| Combine two tables on any topic | `join_csv_sources` | Matches by shared key, explicit gaps when requested and the edition hash |

For a custom join, supply CSV text, an HTTPS publisher reference, the key column and the output column on each side. The endpoint processes the supplied text in memory. Publisher URLs travel with the records. Duplicate right-hand keys are ambiguous. Set `missing` to `keep` to see these and other gaps.

Each CSV can contain up to 8,000 UTF-8 bytes over MCP. The whole request is capped at 32 KiB. Read the next page using the returned `nextOffset` and the same inputs. `sha256` identifies the complete serialized edition across pages.

## Try a nonmedical join

Open the [artworks and artists example](https://arctic-dataset-lab.arnz.chatgpt.site/builder?pair=custom&example=moma) to see how five MoMA artwork records join to five artists on `ConstituentID`. The two [source extracts](../lib/museum-sample.json) are pinned to a publisher revision. The [example recipe](../lib/museum-join.ts) specifies the CSV serialization, publisher URLs and output columns.

The hosted `join_csv_sources` returned five matched records using these inputs and the default options. For example, artist ID `6953` matched *Parc de la Villette project, Paris, France* to Zaha Hadid. The full JSON edition had SHA-256 `696a85783717733585a0f32eb1a452c16dc36ec188abce8c28695aa6447d7c0d`.

Keenable supplies live publisher discovery through a separate website route and can fetch source files during dataset preparation. A hosted MCP join runs against the saved inputs or the CSV text in the request. Site access and the connected plugin provide authentication.

[Request handler](../app/mcp/route.ts) · [Tool registry](../lib/lab-mcp.ts) · [Join and pagination](../lib/lab-mcp-build.ts) · [Shared edition builder](../lib/dataset-builder.ts) · [Connect the private Site plugin](https://arctic-dataset-lab.arnz.chatgpt.site/integrations)
