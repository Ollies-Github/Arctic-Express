# Arctic Dataset Lab

Install the dependencies with `npm ci`, then run `npm run dev` from this directory. The web app can use the public Keenable and Openverse endpoints without credentials.

Ask for a dataset, inspect the proposed query, then approve, revise or reject it. The fMRI recipe joins OpenNeuro ds000105 v3.0.0 stimulus events to acquisition windows from participant 1, run 01. The Creem test link delivers the fixed ten-row face-stimulus metadata export. Image and directory searches produce candidate metadata for individual review.

Choose **Classify Indonesian insurance claims** to review six original synthetic support messages. Edit the brief, correct the suggested queue, and accept or exclude each row. The browser exports approved records with their origin and a content hash. Suggestions use local keyword rules. Review state lasts for this browser session until the page reloads.

The [private hosted workspace](https://arctic-dataset-lab.arnz.chatgpt.site) requires owner access. The [Creem sandbox checkout](https://www.creem.io/test/payment/prod_6p3nu2pH28O2E5Gb1Nipmr) uses simulated payments.

The [release page](https://arctic-dataset-lab.arnz.chatgpt.site/releases/haxby-faces) contains the fixed artifact hash, source-overlap check, Creem test embed and optional price survey. Anonymous browser responses may be revised or removed. The standalone app uses Node 22.13 or newer with SQLite and writes to .local-data/price-feedback.sqlite. Keep that directory on persistent storage for a team installation. The hosted Sites version uses D1. A response records a stated price after the visitor sees the offer.

## Custom dataset editions

Open [/builder](https://arctic-dataset-lab.arnz.chatgpt.site/builder) to join source snapshots or supply two public CSVs. A reviewed brief from the workspace also opens the builder. The county recipe can match EPA, CDC and Census data. The rail recipe matches past weather to observed arrivals. The MRI recipe uses run-relative time. Each preview shows the matching rule, evidence gaps, editable row decisions and a SHA-256 fingerprint.

The one-time Creem sandbox checkout reserves the exact JSON report before payment. Return in the same browser and choose **Verify payment and download**. The server verifies the order against the reserved digest, amount and product, then serves the stored bytes. Keep the SQLite directory on persistent storage when hosting this Next.js copy. The private Sites copy uses D1. Supply `CREEM_TEST_API_KEY` to the server through your secret manager. Set `ARCTIC_SITE_ORIGIN` to your own HTTPS address on another host, or use `localhost` for local checkout. The product includes applicable tax in its US$5 test price.

Buyers can add up to six conditions across publisher fields. Two thresholds on median daily AQI and asthma prevalence alone yield 2,500 distinct, nonempty selections on the pinned county data. The report records the conditions and their effect.

Use **Sell this dataset edition** to create a shareable buy page. Each buyer starts a new Creem sandbox checkout and downloads the frozen file after verification. The nine-county Alabama edition is available in the shop under County air and health.

Run `node --test tests/dataset-builder.mjs` to verify dates, missing and ambiguous matches, comparison arithmetic, question counts and checkout integrity. The versioned data inputs are included for offline building. `python3 scripts/build-recipe-inputs.py /path/to/cache --download` reconstructs the county and weather tables from public sources for comparison with the frozen snapshot.

## Retinal previews and Codex

The retinal viewer uses lossless 128 × 128 previews from the publisher’s RetinaMNIST archive. The viewer preserves the original split, image index and grade. Open the private Site’s [integration page](https://arctic-dataset-lab.arnz.chatgpt.site/integrations) to copy the skill and connect the installed Site plugin. The MCP can find sources, check time coverage and page through deterministic joins. Derive’s Python workflow runs separately.

[See how a request reaches the MCP tools and edition builder](docs/mcp-architecture.md).
