import { assess, catalog, dateMode, purposes, type Dataset } from "./dataset-fit";
import faceRelease from "./face-release.json";
import { buildPage, builderTools, isRecord, pageProperties, readPage } from "./lab-mcp-build";
import retina from "./retina-sample.json";
import { editionCatalog, files } from "./shop-editions";
import sources from "./sources.json";
import rail from "../public/samples/rail-order-report.json";

export { isRecord };

const datasets: Dataset[] = ["retina", "haxby", "winter", "air", "rail", "space", "quake"];
const site = "https://arctic-dataset-lab.arnz.chatgpt.site";
const datasetId = { type: "string", enum: datasets, description: "ID from list_datasets." };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const datasetTools = [
  {
    name: "list_datasets",
    title: "Browse datasets",
    description: "List published Arctic Dataset Lab datasets. Optionally filter by title, topic or publisher. Returns dataset IDs for the other tools.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", maxLength: 80, description: "A topic, title or publisher, such as retina or Rovaniemi." } },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: "get_dataset_card",
    title: "Read a dataset card",
    description: "Read a published dataset's sources, size, available labels, and coverage limits. For RetinaMNIST, includes the retinal viewer and the original benchmark split sizes.",
    inputSchema: {
      type: "object",
      properties: { dataset: datasetId },
      required: ["dataset"],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: "check_dataset_coverage",
    title: "Check dataset coverage",
    description: "Check whether a published dataset supports a specific use, label and time range. Use get_dataset_card to get the supported label and clock values. Unknown is returned when source evidence is missing.",
    inputSchema: {
      type: "object",
      properties: {
        dataset: datasetId,
        purpose: { type: "string", enum: purposes.map(({ value }) => value) },
        label: { type: "string", maxLength: 24, description: "Label value from the dataset card." },
        clock: { type: "string", maxLength: 24, description: "Time basis from the dataset card." },
        date: { type: "string", maxLength: 10, description: "Supply YYYY for year, YYYY-MM for month/acquired/service/arrival, or YYYY-MM-DD for asof. Omit for relative and undated." },
      },
      required: ["dataset", "purpose", "label", "clock"],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: "list_retinal_previews",
    title: "Browse retinal scan previews",
    description: "Find verified image previews by benchmark split or annotated severity grade. Returns image URLs, original array indices, labels, and details of the complete publisher archive.",
    inputSchema: {
      type: "object",
      properties: {
        split: { type: "string", enum: ["train", "val", "test"] },
        grade: { type: "integer", minimum: 0, maximum: 4 },
        ...pageProperties,
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  ...builderTools.map((tool) => ({ ...tool, annotations: readOnly })),
] as const;

function datasetSummary(dataset: Dataset) {
  const { name, publisher, description } = catalog[dataset];
  const path = dataset === "retina" ? "/releases/retinal-scans"
    : dataset === "haxby" ? "/releases/haxby-faces" : "/shop";
  return { dataset, name, publisher, description, url: site + path };
}

function datasetCard(dataset: Dataset) {
  const item = catalog[dataset];
  const overview = { ...datasetSummary(dataset), file: item.file, labels: item.labels, clocks: item.clocks, purposes };

  if (dataset === "haxby") {
    return {
      ...overview,
      count: faceRelease.rows.length,
      sources: sources.fmri,
      coverage: "Participant 1, run 01, using run-relative seconds. Acquisition date is unavailable.",
      limitation: "The labels identify experimental stimuli on a screen. They do not describe diagnoses or clinical outcomes.",
    };
  }
  if (dataset === "rail") {
    return {
      ...overview,
      count: rail.records.length,
      sources: [rail.publisher.url],
      siteDownload: site + "/samples/rail-order-report.json",
      coverage: "December 2025 departure dates for train 265 to Rovaniemi.",
      limitation: "This sample covers observed arrivals, with no records for cancellations.",
    };
  }

  const file = files[dataset];
  const edition = editionCatalog[dataset];
  return {
    ...overview,
    count: file.rows,
    sources: file.sources,
    siteDownload: site + "/shop/" + file.filename,
    downloadType: dataset === "retina" ? "CSV image index and severity labels" : item.file,
    sha256: file.sha256,
    coverage: edition.dates,
    limitation: edition.limit,
    attribution: edition.attribution,
    ...(dataset === "retina" ? { partitions: files.retina.splits } : {}),
  };
}

function selectedDataset(value: unknown): Dataset | undefined {
  return datasets.find((dataset) => dataset === value);
}

function toolError(message: string) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function toolResult(structuredContent: object) {
  return { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
}

function retinalPreviews(args: Record<string, unknown>) {
  const { offset, limit } = readPage(args);
  const { split, grade } = args;
  if (split !== undefined && (typeof split !== "string" || !["train", "val", "test"].includes(split))) {
    throw Error("Use train, val or test for split.");
  }
  if (grade !== undefined && (typeof grade !== "number" || !Number.isInteger(grade) || grade < 0 || grade > 4)) {
    throw Error("Use an integer grade from 0 to 4.");
  }

  const selected = retina.samples.filter((item) => (split === undefined || item.split === split) && (grade === undefined || item.grade === grade));
  const samples = selected.slice(offset, offset + limit).map((item) => ({
    split: item.split,
    grade: item.grade,
    label: retina.grades.find(({ value }) => value === item.grade)?.label,
    array: item.split + "_images",
    index: item.index,
    imageUrl: site + item.src,
    sha256: item.sha256,
  }));
  return {
    dataset: retina.dataset,
    url: site + "/releases/retinal-scans",
    archive: { url: retina.sources.archive, record: retina.sources.record, bytes: retina.sources.archiveBytes, sha256: retina.sources.archiveSha256 },
    license: retina.license,
    usage: retina.usage,
    selection: retina.selection,
    width: retina.imageWidth,
    height: retina.imageHeight,
    offset,
    total: selected.length,
    nextOffset: offset + samples.length < selected.length ? offset + samples.length : null,
    samples,
  };
}

export async function callDatasetTool(name: unknown, args: unknown) {
  const tool = datasetTools.find((candidate) => candidate.name === name);
  if (!tool) return toolError("Unknown dataset tool. Use tools/list for the available names.");
  if (!isRecord(args) || Object.keys(args).some((key) => !Object.hasOwn(tool.inputSchema.properties, key))) {
    return toolError("Supply an arguments object using only the fields listed in the tool schema.");
  }

  if (name === "build_dataset" || name === "join_csv_sources" || name === "list_retinal_previews") {
    try {
      return toolResult(name === "list_retinal_previews" ? retinalPreviews(args) : await buildPage(name, args));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : "Unable to read or build this dataset page.");
    }
  }

  if (name === "list_datasets") {
    const query = args.query === undefined ? "" : args.query;
    if (typeof query !== "string" || query.length > 80) return toolError("Use a query of at most 80 characters.");
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const results = datasets.map(datasetSummary).filter((entry) => {
      const searchable = [entry.dataset, entry.name, entry.publisher, entry.description].join(" ").toLowerCase();
      return terms.every((term) => searchable.includes(term));
    });
    return toolResult({ datasets: results });
  }

  const dataset = selectedDataset(args.dataset);
  if (!dataset) return toolError("Choose a dataset ID returned by list_datasets.");
  if (name === "get_dataset_card") return toolResult(datasetCard(dataset));

  const { purpose, label, clock } = args;
  const date = args.date === undefined ? "" : args.date;
  const card = catalog[dataset];
  if (typeof purpose !== "string" || !purposes.some((option) => option.value === purpose)) {
    return toolError("Choose inspect, train, or cause for purpose.");
  }
  if (typeof label !== "string" || typeof clock !== "string" ||
    !card.labels.some((option) => option.value === label) || !card.clocks.some((option) => option.value === clock)) {
    return toolError("Use the label and clock values returned by get_dataset_card for this dataset.");
  }
  const mode = dateMode(clock);
  if (typeof date !== "string" || date.length > 10 || (!mode && date !== "")) {
    return toolError("Supply a date in the format expected by the selected clock, if it requires one.");
  }
  const evaluation = assess(dataset, { purpose, label, clock, date });
  if (!evaluation) {
    const pattern = mode === "year" ? "YYYY" : mode === "month" ? "YYYY-MM" : "YYYY-MM-DD";
    return toolError("Supply a valid " + pattern + " for the selected clock.");
  }
  return toolResult({ dataset, criteria: { purpose, label, clock, date: date || null }, ...evaluation });
}
