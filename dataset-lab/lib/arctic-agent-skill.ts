export const arcticAgentSkill = `---
name: arctic-dataset-lab
description: Use Arctic Dataset Lab MCP to find research datasets, verify labels and time coverage, join publisher data, retrieve edition rows, and inspect retinal scan previews.
---

# Arctic Dataset Lab

Connect the Arctic Dataset Lab plugin from Plugins → Personal → Created by you in Codex or ChatGPT. Use the connected tools when the user asks for dataset evidence or a custom edition.

1. Find a release with list_datasets. Call get_dataset_card to confirm the publisher, label, file format and limitations.
2. Run check_dataset_coverage for the requested label, intended use and time clock. If a date or label is unverified, report that gap and ask before substituting a different release or clock.
3. For an EPA × CDC × Census, Fintraffic × FMI, or OpenNeuro edition, run build_dataset. For two source tables supplied by the user, use join_csv_sources with the CSV text, publisher URLs, exact join keys and selected value columns. Resolve units, date meanings, duplicates and licence terms before presenting a resulting dataset.
4. Report rows in and out, unmatched records, source references, the rule used and the edition SHA-256. For larger sets, request the next offset with the same inputs and verify that the edition fingerprint matches. Preserve empty and missing values.
5. Present a compact table showing the sources and a sample of the actual rows. Link the retinal viewer for images and the builder for human review. Keep source labels distinct from interpretation.

## Try it

Ask Codex to build the Alabama county edition with CDC diabetes estimates, Census geography and at least 330 monitored days.

~~~json
{"pair":"county","options":{"measure":"DIABETES","coverage":"330","geography":"on","state":"Alabama"},"sampleLimit":3}
~~~

For retinal data, call list_retinal_previews with split "test" and grade 4 to find example images. Pair the returned image links with their labels and index. Retain the original training, validation and test splits.

Viewer: https://arctic-dataset-lab.arnz.chatgpt.site/releases/retinal-scans
Builder: https://arctic-dataset-lab.arnz.chatgpt.site/builder
`;
