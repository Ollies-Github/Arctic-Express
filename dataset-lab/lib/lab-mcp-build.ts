import { defaults, type Recipe, type SourceTable } from "./builder-schema";
import { conditionFields, normalizeCriteria } from "./cohort-rules";
import { buildEdition, serialize, states } from "./dataset-builder";

const presets = ["county", "rail", "mri"] as const;
const maxCSVBytes = 8_000;
const maxPageBytes = 24_000;
const maxOffset = 2_000;
const normalizations = ["exact", "trim", "fold"];
const missingOptions = ["drop", "keep"];
export const pageProperties = {
  offset: { type: "integer", minimum: 0, maximum: maxOffset, description: "Zero-based row offset. Continue with the returned nextOffset." },
  sampleLimit: { type: "integer", minimum: 1, maximum: 20, description: "Rows per page, default 5. The response may use a smaller page for wide rows." },
};

export const builderTools = [
  {
    name: "build_dataset",
    title: "Build a dataset from matched sources",
    description: "Build a deterministic edition from frozen county, rail or fMRI sources. Returns source evidence, coverage counts, a row page and a fingerprint of the complete edition. All computation is read-only.",
    inputSchema: {
      type: "object",
      properties: {
        pair: { type: "string", enum: presets },
        options: {
          type: "object", maxProperties: 12, additionalProperties: { type: "string", maxLength: 45 },
          description: "Builder options. County example: measure DIABETES, state Alabama, coverage 330, geography on. Rail example: period 2025-12, clock arrival. fMRI example: stimulus face, period relative.",
        },
        criteria: {
          type: "object", required: ["logic", "conditions"], additionalProperties: false,
          properties: {
            logic: { type: "string", enum: ["all", "any"] },
            conditions: {
              type: "array", maxItems: 6,
              items: {
                type: "object", required: ["field", "operator"], additionalProperties: false,
                properties: {
                  field: { type: "string", maxLength: 48, description: "Source field key, such as prevalence_percent, temperature_c or overlap_seconds." },
                  operator: { type: "string", enum: ["gte", "lte", "equals", "contains", "missing", "present"] },
                  value: { type: "string", maxLength: 100, description: "Required except for missing and present. Pass numeric operands as strings." },
                },
              },
            },
          },
        },
        ...pageProperties,
      },
      required: ["pair"],
      additionalProperties: false,
    },
  },
  {
    name: "join_csv_sources",
    title: "Join two CSV sources by key",
    description: "Join two already obtained CSV texts by their declared key columns. Publisher URLs are retained as provenance. Provide public data you are permitted to use. The tool does not fetch URLs or store the CSVs.",
    inputSchema: {
      type: "object",
      properties: {
        left: tableSchema("Left"),
        right: tableSchema("Right"),
        normalization: { type: "string", enum: normalizations, default: "exact" },
        missing: { type: "string", enum: missingOptions, default: "drop" },
        ...pageProperties,
      },
      required: ["left", "right"],
      additionalProperties: false,
    },
  },
] as const;

function tableSchema(side: string) {
  return {
    type: "object", required: ["url", "csv", "key", "field"], additionalProperties: false,
    properties: {
      url: { type: "string", maxLength: 600, description: side + " publisher's public HTTPS URL." },
      csv: { type: "string", maxLength: maxCSVBytes, description: side + " comma-delimited CSV with headers, up to 8,000 UTF-8 bytes." },
      key: { type: "string", minLength: 1, maxLength: 120, description: "Header of this source's join key." },
      field: { type: "string", minLength: 1, maxLength: 120, description: "Header of the value to include in output." },
    },
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readPage(args: Record<string, unknown>) {
  const { offset: pageOffset = 0, sampleLimit: pageLimit = 5 } = args;
  if (
    typeof pageOffset !== "number" || !Number.isInteger(pageOffset) || pageOffset < 0 || pageOffset > maxOffset ||
    typeof pageLimit !== "number" || !Number.isInteger(pageLimit) || pageLimit < 1 || pageLimit > 20
  ) {
    throw Error("Use an integer offset from 0 to 2,000 and a sampleLimit from 1 to 20.");
  }
  return { offset: pageOffset, limit: pageLimit };
}

function presetRecipe(args: Record<string, unknown>): Recipe {
  const pair = presets.find((item) => item === args.pair);
  if (!pair) throw Error("Choose county, rail, or mri for pair.");
  const recipe = defaults(pair);
  const options = args.options === undefined ? {} : args.options;
  if (!isRecord(options) || Object.keys(options).length > 12) throw Error("Supply a builder options object.");

  for (const [key, value] of Object.entries(options)) {
    if (key === "state" && pair === "county") {
      if (typeof value !== "string" || !states.includes(value)) throw Error("Use a full state name available in the county dataset.");
      recipe.options.state = value;
      continue;
    }
    if (!Object.hasOwn(recipe.options, key) || typeof value !== "string" || value.length > 45) {
      throw Error("Use the builder's option names and string values for this source pair.");
    }
    recipe.options[key] = value;
  }

  if (args.criteria !== undefined) {
    const raw = args.criteria;
    if (!isRecord(raw) || Object.keys(raw).some((key) => key !== "logic" && key !== "conditions")) {
      throw Error("Supply criteria with logic and conditions.");
    }
    const criteria = normalizeCriteria(raw, pair);
    const activeFields = new Set(conditionFields(pair, recipe.options).map(([field]) => field));
    if (criteria?.conditions.some(({ field }) => !activeFields.has(field))) {
      throw Error("Every condition needs a field available in the selected options.");
    }
    recipe.criteria = criteria;
  }
  return recipe;
}

function sourceTable(value: unknown): SourceTable {
  if (!isRecord(value) || Object.keys(value).some((key) => !["url", "csv", "key", "field"].includes(key))) {
    throw Error("Each source needs a URL, CSV text, key column and value column.");
  }
  const { url, csv, key, field } = value;
  if (typeof url !== "string" || url.length > 600 || typeof csv !== "string" || !csv.trim() ||
    new TextEncoder().encode(csv).byteLength > maxCSVBytes || typeof key !== "string" || key.length > 120 ||
    typeof field !== "string" || field.length > 120) {
    throw Error("Use short public links, valid column names and at most 8,000 UTF-8 bytes per CSV.");
  }
  return { url, csv, key, field };
}

function csvRecipe(args: Record<string, unknown>): Recipe {
  const recipe = defaults("custom");
  const { normalization = "exact", missing = "drop" } = args;
  if (typeof normalization !== "string" || !normalizations.includes(normalization) ||
    typeof missing !== "string" || !missingOptions.includes(missing)) {
    throw Error("Use exact, trim, or fold normalization and drop or keep missing rows.");
  }
  recipe.options.normalization = normalization;
  recipe.options.missing = missing;
  recipe.external = [sourceTable(args.left), sourceTable(args.right)];
  return recipe;
}

export async function buildPage(name: "build_dataset" | "join_csv_sources", args: Record<string, unknown>) {
  const { offset, limit } = readPage(args);
  const recipe = name === "build_dataset" ? presetRecipe(args) : csvRecipe(args);
  const edition = buildEdition(recipe);
  const serialized = await serialize(edition);
  const { records, ...details } = JSON.parse(serialized.body) as { records: unknown[] } & Record<string, unknown>;

  const rows = [];
  const encoder = new TextEncoder();
  let pageBytes = 0;
  for (const record of records.slice(offset, offset + limit)) {
    pageBytes += encoder.encode(JSON.stringify(record)).byteLength;
    if (rows.length && pageBytes > maxPageBytes) break;
    rows.push(record);
  }
  const next = offset + rows.length;
  return {
    ...details,
    sha256: serialized.sha,
    editionBytes: serialized.bytes,
    offset,
    total: records.length,
    nextOffset: next < records.length ? next : null,
    rows,
  };
}
