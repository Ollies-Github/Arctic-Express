import { normalizeCriteria, type Criteria } from "./cohort-rules";
export const version = "cross-source-1" as const;
export type Pair = "county" | "rail" | "mri" | "custom";
export type Option = readonly [key: string, label: string];
export type Field = { key: string; question: string; options: readonly Option[]; help?: string };
export const measures: Option[] = [
  ["CASTHMA", "Current asthma"],
  ["DIABETES", "Diagnosed diabetes"],
  ["COPD", "Chronic obstructive pulmonary disease"],
];
export const stimuli: Option[] = [
  "all",
  "face",
  "cat",
  "house",
  "scissors",
  "bottle",
  "shoe",
  "chair",
  "scrambledpix",
].map((x) => [
  x,
  x === "all"
    ? "Any annotated stimulus"
    : x === "scrambledpix"
      ? "Scrambled pictures"
      : x[0].toUpperCase() + x.slice(1),
]);
export type Comparison = { reference: string; field: string; operation: "difference" | "ratio" };
export type Answer = {
  comparison?: Comparison;
  include?: boolean;
  detail?: boolean;
  review?: "accepted" | "flagged";
  note?: string;
};
export type SourceTable = { url: string; csv: string; key: string; field: string };
export type Recipe = {
  version: typeof version;
  pair: Pair;
  criteria?: Criteria;
  brief?: string;
  options: Record<string, string>;
  answers: Record<string, Answer>;
  external?: [SourceTable, SourceTable];
};
export const pairNames: Record<Pair, string> = {
  county: "County air & health",
  rail: "Arctic arrivals",
  mri: "Brain scan windows",
  custom: "Your source files",
};
export function isPair(x: unknown): x is Pair {
  return typeof x === "string" && Object.hasOwn(pairNames, x);
}
export const commonFields: Field[] = [
  {
    key: "missing",
    question: "What should happen when a source has no match?",
    options: [
      ["drop", "Export matched rows"],
      ["keep", "Keep gaps and explain them"],
    ],
  },
  {
    key: "detail",
    question: "How much supporting evidence should travel with each row?",
    options: [
      ["full", "Include the underlying measurements"],
      ["compact", "Keep the result and both source references"],
    ],
  },
  {
    key: "purpose",
    question: "How will you use the result?",
    options: [
      ["describe", "Describe the observations"],
      ["model", "Develop a model"],
      ["cause", "Investigate a causal question"],
    ],
  },
];
export const sourceFields: Record<Pair, Field[]> = {
  county: [
    { key: "measure", question: "Which CDC outcome are you studying?", options: measures },
    {
      key: "exposure",
      question: "How should we summarize the EPA readings?",
      options: [
        ["median", "Median daily AQI"],
        ["unhealthy", "Days above AQI 100"],
      ],
    },
    {
      key: "coverage",
      question: "How many measured days does a county need?",
      options: [
        ["1", "Any coverage"],
        ["270", "At least 270 days"],
        ["330", "At least 330 days"],
        ["365", "All 365 days"],
      ],
    },
    {
      key: "geography",
      question: "Should we also join the Census county gazetteer?",
      options: [
        ["off", "EPA and CDC only"],
        ["on", "Add land area and representative coordinates"],
      ],
    },
    {
      key: "period",
      question: "Which reporting period must the sources support?",
      options: [
        ["2022", "Reporting year 2022"],
        ["2022-06", "June 2022 only"],
      ],
      help: "The health estimates describe the year as a whole.",
    },
  ],
  rail: [
    {
      key: "clock",
      question: "Which date decides membership?",
      options: [
        ["arrival", "Actual arrival in UTC"],
        ["service", "Published departure date"],
      ],
    },
    {
      key: "period",
      question: "Which dates should be included?",
      options: [
        ["all", "All 31 December departures"],
        ["2025-12", "December 2025"],
        ["2026-01", "January 2026"],
      ],
    },
    {
      key: "age",
      question: "How old may the last completed weather hour be?",
      options: [
        ["60", "Up to 60 minutes"],
        ["30", "Up to 30 minutes"],
        ["15", "Up to 15 minutes"],
      ],
    },
    {
      key: "samples",
      question: "How many observations must that hour contain?",
      options: [
        ["1", "At least 1"],
        ["10", "At least 10"],
        ["12", "At least 12"],
      ],
    },
  ],
  mri: [
    {
      key: "stimulus",
      question: "Which experimental label belongs in the file?",
      options: stimuli,
    },
    {
      key: "overlap",
      question: "How much stimulus exposure qualifies a scan window?",
      options: [
        ["0", "Any positive overlap"],
        ["0.5", "At least half a second"],
        ["1", "At least one second"],
      ],
    },
    {
      key: "period",
      question: "Which clock are you using?",
      options: [
        ["relative", "Seconds from the start of run 01"],
        ["2022-06", "Acquired in June 2022"],
      ],
      help: "The pinned files provide a run clock. They do not establish an acquisition month.",
    },
  ],
  custom: [
    {
      key: "normalization",
      question: "How should the two keys be compared?",
      options: [
        ["exact", "Exact text, including leading zeros"],
        ["trim", "Trim surrounding spaces"],
        ["fold", "Trim and ignore letter case"],
      ],
    },
  ],
};
export function defaults(pair: Pair): Recipe {
  return {
    version,
    pair,
    options: Object.fromEntries(
      [...sourceFields[pair], ...commonFields].map((f) => [f.key, f.options[0][0]]),
    ),
    answers: {},
  };
}
export function normalize(raw: unknown): Recipe {
  return readRecipe(raw, false);
}

export function restoreDraft(raw: unknown): Recipe {
  return readRecipe(raw, true);
}

function readRecipe(raw: unknown, editing: boolean): Recipe {
  if (!raw || typeof raw !== "object") throw Error("Choose a source pairing.");
  const x = raw as Partial<Recipe>;
  if (x.version !== version || !isPair(x.pair)) throw Error("This recipe version is unavailable.");
  const r = defaults(x.pair);
  const criteria = normalizeCriteria(x.criteria, x.pair);
  if (criteria) r.criteria = criteria;
  if (typeof x.brief === "string" && x.brief.trim()) r.brief = x.brief.trim().slice(0, 620);
  for (const field of [...sourceFields[r.pair], ...commonFields]) {
    const value = x.options?.[field.key];
    const calendar =
      field.key === "period" &&
      typeof value === "string" &&
      /^(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(value);
    if (!calendar && !field.options.some(([id]) => id === value))
      throw Error("Choose an available option for " + field.question);
    r.options[field.key] = value!;
  }
  if (r.pair === "county" && x.options?.state) {
    if (!/^[A-Za-z .-]{2,45}$/.test(x.options.state))
      throw Error("Select a county monitoring state.");
    r.options.state = x.options.state;
  }
  if (r.pair === "custom" && !(editing && x.external === undefined)) {
    if (!Array.isArray(x.external) || x.external.length !== 2)
      throw Error("Add both source files and their publisher links.");
    const tables = x.external.map((t) => {
      if (
        !t ||
        typeof t.url !== "string" ||
        t.url.length > 1500 ||
        typeof t.csv !== "string" ||
        t.csv.length > 120000 ||
        (!editing && !t.csv.trim())
      )
        throw Error(
          "Add each CSV with its public source address. Limit each file to 120,000 characters.",
        );
      if (editing) {
        if (typeof t.key !== "string" || typeof t.field !== "string" || t.key.length > 120 || t.field.length > 120)
          throw Error("Invalid saved column selection.");
        return { url: t.url, csv: t.csv, key: t.key, field: t.field };
      }
      let u: URL;
      try {
        u = new URL(t.url);
      } catch {
        throw Error("Enter a full HTTPS publisher address.");
      }
      if (u.protocol !== "https:" || u.username || u.password)
        throw Error("Use a public HTTPS publisher address.");
      if (typeof t.key !== "string" || !t.key || typeof t.field !== "string" || !t.field)
        throw Error("Select a key and output column from both files.");
      return { url: u.href, csv: t.csv, key: t.key, field: t.field };
    });
    if (!editing && tables[0].url === tables[1].url) throw Error("Provide two different source addresses.");
    r.external = [tables[0], tables[1]];
  }
  const entries = Object.entries(x.answers ?? {});
  if (entries.length > 2000) throw Error("This edition supports 2,000 reviewed rows.");
  for (const [id, value] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!/^[a-z0-9:-]{1,60}$/i.test(id) || !value || typeof value !== "object")
      throw Error("Invalid record decision.");
    const a: Answer = {};
    if (value.comparison) {
      const c = value.comparison;
      if (
        typeof c.reference !== "string" ||
        !/^[a-z0-9:-]{1,60}$/i.test(c.reference) ||
        typeof c.field !== "string" ||
        !/^[a-z_]{1,48}$/.test(c.field) ||
        !["difference", "ratio"].includes(c.operation)
      )
        throw Error("Invalid reference observation.");
      a.comparison = { reference: c.reference, field: c.field, operation: c.operation };
    }
    if (typeof value.include === "boolean") a.include = value.include;
    if (typeof value.detail === "boolean") a.detail = value.detail;
    if (value.review === "accepted" || value.review === "flagged") a.review = value.review;
    if (typeof value.note === "string" && value.note.trim())
      a.note = value.note.trim().slice(0, 240);
    if (Object.keys(a).length) r.answers[id] = a;
  }
  return r;
}
