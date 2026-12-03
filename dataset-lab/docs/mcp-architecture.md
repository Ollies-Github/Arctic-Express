# How a dataset reaches Codex

[Open the hosted MCP architecture diagram](https://arctic-dataset-lab.arnz.chatgpt.site/mcp-architecture)

The hosted Arctic Dataset Lab exposes six read-only tools. A client can inspect a published collection or supply two small CSV tables from any subject area. Each join returns evidence for its rows and a fingerprint for the complete edition.

```mermaid
flowchart TD
    Client["Codex with the Arctic Dataset Lab plugin"]
    Gate["ChatGPT Sites · authenticate and check site access"]
    Route["POST /mcp · JSON-RPC"]
    Registry["Tool registry and argument checks"]
    Catalog["Browse datasets, cards and date coverage"]
    Retina["Select retinal previews by split and grade"]
    Preset["Build a county, rail or fMRI edition"]
    Custom["Join two caller-supplied CSV tables"]
    Snapshots[("Bundled publisher snapshots and indexes")]
    Engine["Shared edition builder · match, filter and explain gaps"]
    Page["Serialize the full edition · SHA-256 · return one page"]
    Result["Tool result in Codex"]
    Studio["Website dataset builder"]

    Client --> Gate --> Route
    Route -->|tools/list| Client
    Route -->|tools/call| Registry
    Registry --> Catalog & Retina & Preset & Custom
    Snapshots --> Catalog & Retina & Preset
    Catalog & Retina --> Result
    Preset & Custom --> Engine --> Page --> Result
    Studio --> Engine
```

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

The website also offers Keenable discovery and Creem test checkout through separate routes. An MCP join uses neither provider. Copying SKILL.md gives the client usage instructions. Site access and the connected plugin provide authentication.

[Request handler](../app/mcp/route.ts) · [Tool registry](../lib/lab-mcp.ts) · [Join and pagination](../lib/lab-mcp-build.ts) · [Shared edition builder](../lib/dataset-builder.ts) · [Connect the private Site plugin](https://arctic-dataset-lab.arnz.chatgpt.site/integrations)
