# Dataset Atlas

A conversational workspace for building and inspecting research datasets. Ask for a cohort, refine the requirements in a follow-up, and inspect the records that survive the join. A real MRI volume viewer, matched record tables and versioned manifests sit alongside the chat.

[MCP architecture diagram and tool guide](dataset-lab/docs/mcp-architecture.md)

## Run locally

With Python 3.11 or newer, run `python3 explorer/server.py` from the repository root and open [Dataset Atlas](http://127.0.0.1:8731/#chat). No frontend build is required. Saved collections and local CSV joins work offline.

For live chat, set `ANTHROPIC_API_KEY` in the server environment or in the local macOS `apikey` helper. Choose Haiku 5.5 or Opus 5.5 in the composer. Each answer includes a usage receipt. Open **API usage** for the session totals.

Try “Find ON-Harmony T1 scans on scanner software 5.6.1.1.” Then ask “Only keep participants scanned on both versions.” For a nonmedical example, ask “Which train 265 arrivals at Rovaniemi were more than 15 minutes late for December 2025 departures?”

[Setup, Keenable and Creem integrations, and data credits](explorer/README.md)

## Dataset Builder

Run `python3 app.py` from the repository root and open [Dataset Builder](http://127.0.0.1:8765/). It imports matching dataset records, reviews them with Claude, and uses Keenable to fill compatible gaps before exporting JSONL.

[Setup, budgets, and export format](DATASET_BUILDER.md)
