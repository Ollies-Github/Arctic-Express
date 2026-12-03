"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { museumRecipe } from "../lib/museum-join";
import { recipeForBrief } from "../lib/builder-brief";
import { CohortConditions } from "./cohort-conditions";
import { conditionFields } from "../lib/cohort-rules";
import { RecordComparison } from "./record-comparison";
import { LabNavigation } from "./lab-navigation";
import { SourceTableEditor, SourceDiscovery, emptyTable } from "./custom-source-tables";
import { CustomCheckout } from "./custom-checkout";
import {
  buildEdition,
  qualityNote,
  states,
  type Build,
  type Evidence,
} from "../lib/dataset-builder";
import {
  commonFields,
  defaults,
  isPair,
  restoreDraft,
  pairNames,
  sourceFields,
  type Answer,
  type Pair,
  type Recipe,
  type SourceTable,
} from "../lib/builder-schema";
const pairs = Object.keys(pairNames) as Pair[];
const contexts: Record<Pair, { publishers: string; image?: string; alt: string; caption: string }> =
  {
    county: {
      publishers: "EPA × CDC × Census",
      image: "/shop/air.webp",
      alt: "Observed county air quality against estimated asthma prevalence",
      caption: "County air and asthma observations from the original release",
    },
    rail: {
      publishers: "Fintraffic × FMI",
      image: "/shop/winter.webp",
      alt: "Temperature observations for the December rail release",
      caption: "Temperature at Rovaniemi arrivals in the original release",
    },
    mri: {
      publishers: "OpenNeuro events × scan timing",
      image: "/voxels/vol-020-layers.png",
      alt: "Stacked slices from one measured brain volume",
      caption: "Haxby participant 1 · run 01 · volume 020",
    },
    custom: {
      publishers: "Two public CSV sources",
      alt: "",
      caption: "Choose the column that identifies the same observation in both files.",
    },
  };
const draftKey = "arctic-custom-draft-v1:";
function openDraft(pair: Pair, museumExample = false) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey + (museumExample ? "example-moma" : pair)) || "null");
    if (saved && saved.pair === pair) return restoreDraft(saved);
  } catch {
    /* A fresh recipe works when storage is unavailable. */
  }
  return museumExample ? museumRecipe() : defaults(pair);
}
function RowReview({
  row,
  build,
  change,
}: {
  row: Evidence;
  build: Build;
  change: (a: Answer) => void;
}) {
  const a = build.recipe.answers[row.id] || {};
  const selected = a.include ?? (row.matched || build.recipe.options.missing === "keep"),
    detail = a.detail ?? build.recipe.options.detail === "full";
  function toggle<T extends boolean | string>(
    text: string,
    values: [T, string][],
    current: T | undefined,
    apply: (v: T) => void,
  ) {
    return (
      <fieldset className="rowQuestion">
        <legend>{text}</legend>
        <div>
          {values.map(([value, label]) => (
            <button
              type="button"
              key={String(value)}
              aria-pressed={current === value}
              onClick={() => apply(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <section className="evidenceDrawer" aria-label="Record review">
      <div className="drawerTitle">
        <div>
          <p className="eyebrow">Record review</p>
          <h3>{row.name}</h3>
        </div>
        <b className={row.matched ? "matchedTag" : "gapTag"}>{row.reason}</b>
      </div>
      <dl>
        {Object.entries({ ...row.base, ...row.extra }).map(([k, v]) => (
          <div key={k}>
            <dt>{k.replace(/_/g, " ")}</dt>
            <dd>{v === null ? "Missing" : String(v) || "—"}</dd>
          </div>
        ))}
      </dl>
      <div className="builderRefs">
        {row.references.map((v, i) => (
          <a key={v} href={v} target="_blank" rel="noreferrer">
            Source {i + 1} ↗
          </a>
        ))}
      </div>
      {toggle<boolean>(
        row.prompts[0],
        [
          [true, "Include row"],
          [false, "Omit row"],
        ],
        selected,
        (v) => change({ ...a, include: v }),
      )}
      {toggle<boolean>(
        row.prompts[1],
        [
          [true, "Include evidence fields"],
          [false, "Use compact fields"],
        ],
        detail,
        (v) => change({ ...a, detail: v }),
      )}
      {toggle<string>(
        row.prompts[2],
        [
          ["accepted", "Accept evidence"],
          ["flagged", "Flag for review"],
        ],
        a.review,
        (v) => change({ ...a, review: v as Answer["review"] }),
      )}
      <label className="noteQuestion">
        {row.prompts[3]}
        <input
          maxLength={240}
          placeholder="Optional note for this row"
          value={a.note || ""}
          onChange={(e) => change({ ...a, note: e.target.value })}
        />
      </label>
      <RecordComparison
        key={row.id}
        build={build}
        row={row}
        saved={a.comparison}
        apply={(c) => {
          const next = { ...a };
          if (c) next.comparison = c;
          else delete next.comparison;
          change(next);
        }}
      />
      {Object.keys(a).length > 0 && (
        <button className="resetRow" onClick={() => change({})}>
          Reset this record to the edition rules
        </button>
      )}
    </section>
  );
}
function EvidenceQueue({
  build,
  update,
}: {
  build: Build;
  update: (id: string, a: Answer) => void;
}) {
  const [query, setQuery] = useState(""),
    [scope, setScope] = useState("all"),
    [position, setPosition] = useState(0);
  const rows = useMemo(
    () =>
      build.rows.filter(
        (r) =>
          (scope === "all" ||
            (scope === "gap" && !r.matched) ||
            (scope === "flagged" && build.recipe.answers[r.id]?.review === "flagged") ||
            (scope === "open" && !build.recipe.answers[r.id]?.review)) &&
          r.name.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [build, scope, query],
  );
  const index = Math.max(0, Math.min(position, rows.length - 1)),
    row = rows[index];
  return (
    <section className="workSection" id="row-review">
      <div className="sectionTitle">
        <h2>Review individual rows</h2>
        <span>{build.questionCount.toLocaleString("en-US")} available questions</span>
      </div>
      <p>
        Every record has four optional decisions. Keep or omit it, choose evidence fields, mark its
        review status or leave a handoff note. Edition rules cover everything you skip.
      </p>
      <p className="comparisonCount">
        <strong>{build.comparisons.toLocaleString("en-US")} reference comparisons</strong> across
        eligible record pairs and numeric measures. Open a record to calculate one.
      </p>
      <div className="recordSearch">
        <label>
          Find a record
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPosition(0);
            }}
            placeholder="Search a name, date or record ID"
          />
        </label>
        <label>
          Show
          <select
            aria-label="Show records"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setPosition(0);
            }}
          >
            <option value="all">All candidates</option>
            <option value="gap">Source gaps</option>
            <option value="open">Awaiting review</option>
            <option value="flagged">Flagged records</option>
          </select>
        </label>
      </div>
      {row ? (
        <>
          <div className="recordStepper">
            <button
              aria-label="Previous record"
              disabled={index === 0}
              onClick={() => setPosition(index - 1)}
            >
              ←
            </button>
            <span>
              Record {index + 1} of {rows.length.toLocaleString("en-US")}
            </span>
            <button
              aria-label="Next record"
              disabled={index >= rows.length - 1}
              onClick={() => setPosition(index + 1)}
            >
              →
            </button>
          </div>
          <RowReview row={row} build={build} change={(a) => update(row.id, a)} />
        </>
      ) : (
        <p className="builderNotice">
          No records match this view. Change the rules or clear the record filters.
        </p>
      )}
    </section>
  );
}
export function DatasetBuilder() {
  const [recipe, setRecipe] = useState<Recipe>(() => defaults("county")),
    [loaded, setLoaded] = useState(false),
    [museumExample, setMuseumExample] = useState(false);
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const params = new URLSearchParams(location.search),
      q = params.get("pair"),
      brief = params.get("brief")?.trim();
    let p: Pair = "county";
    try {
      const last = sessionStorage.getItem(draftKey + "last");
      if (isPair(last)) p = last;
    } catch {}
    if (isPair(q)) p = q;
    const useMuseum = !brief && q === "custom" && params.get("example") === "moma";
    setMuseumExample(useMuseum);
    setRecipe(brief ? recipeForBrief(brief, q) : openDraft(p, useMuseum));
    if (brief) {
      const u = new URL(location.href);
      u.searchParams.delete("brief");
      history.replaceState(null, "", u);
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded)
      try {
        if (!museumExample) sessionStorage.setItem(draftKey + "last", recipe.pair);
        sessionStorage.setItem(draftKey + (museumExample ? "example-moma" : recipe.pair), JSON.stringify(recipe));
      } catch {}
  }, [recipe, loaded, museumExample]);
  const pair = recipe.pair,
    info = contexts[pair];
  const result = useMemo(() => {
    try {
      return { build: buildEdition(recipe), error: "" };
    } catch (e) {
      return { build: null, error: e instanceof Error ? e.message : "Check the inputs." };
    }
  }, [recipe]);
  const b = result.build;
  function switchPair(p: Pair) {
    if (p === pair) return;
    setMuseumExample(false);
    setRecipe(openDraft(p));
    const u = new URL(location.href);
    u.searchParams.set("pair", p);
    u.searchParams.delete("example");
    history.replaceState(null, "", u);
  }
  function setOption(k: string, v: string) {
    setRecipe((r) => {
      const options = { ...r.options, [k]: v },
        allowed = new Set(conditionFields(r.pair, options).map(([key]) => key));
      const conditions = r.criteria?.conditions.filter((c) => allowed.has(c.field));
      return {
        ...r,
        options,
        criteria: conditions?.length ? { logic: r.criteria!.logic, conditions } : undefined,
        ...(["measure", "stimulus", "normalization"].includes(k) ? { answers: {} } : {}),
      };
    });
  }
  function setTable(i: 0 | 1, t: SourceTable) {
    setRecipe((r) => {
      const external: [SourceTable, SourceTable] = [
        r.external?.[0] ?? emptyTable(),
        r.external?.[1] ?? emptyTable(),
      ];
      external[i] = t;
      return { ...r, external, answers: {} };
    });
  }
  function update(id: string, answer: Answer) {
    setRecipe((r) => {
      const answers = { ...r.answers };
      if (Object.keys(answer).length) answers[id] = answer;
      else delete answers[id];
      return { ...r, answers };
    });
  }
  return (
    <main className="lab buildLab">
      <div className="labFrame">
        <LabNavigation active="builder" />
        <div id="lab-content" tabIndex={-1}>
          <header className="builderHero">
            <div>
              <p className="eyebrow">Arctic Dataset Lab / Builder</p>
              <h1>{museumExample ? "Join artworks and artists" : "Build your dataset"}</h1>
              <p>
                {museumExample ? "This editable example starts with two excerpts from MoMA’s collection. Each artwork matches an artist through its ConstituentID." :
                  "Choose the sources, set the time and decide what counts as a match. Review the rows before ordering your file."}
              </p>
              {museumExample && <a href="/builder?pair=custom">Join my own CSV files</a>}
            </div>
            <figure>
              {info.image ? (
                <img src={info.image} alt={info.alt} />
              ) : (
                <div className="csvArt" aria-hidden="true">
                  <i>CSV</i>
                  <b>×</b>
                  <i>CSV</i>
                </div>
              )}
              <figcaption>{info.caption}</figcaption>
            </figure>
          </header>
          {recipe.brief && (
            <div className="requestSlip">
              <span className="eyebrow">From your conversation</span>
              <strong>{recipe.brief}</strong>
              <p>
                Review the rules below. The file follows those choices, including the time and label
                they actually support.
              </p>
            </div>
          )}
          <section aria-label="Choose source pairing" className="pairTabs">
            {pairs.map((p) => (
              <button key={p} aria-pressed={pair === p} onClick={() => switchPair(p)}>
                <strong>{pairNames[p]}</strong>
                <small>{contexts[p].publishers}</small>
              </button>
            ))}
          </section>
          <div className="builderGrid">
            <div className="buildMain">
              <section className="workSection">
                <div className="sectionTitle">
                  <h2>Set the join rules</h2>
                </div>
                {pair === "custom" && (
                  <>
                    <p>
                      Use public or shareable files. On checkout, this site stores the resulting
                      report. Creem receives a fingerprint of the edition.
                    </p>
                    <SourceDiscovery
                      initialQuery={recipe.brief || ""}
                      choose={(i, url) =>
                        setTable(i, { ...(recipe.external?.[i] ?? emptyTable()), url })
                      }
                    />
                    <div className="tablePair">
                      {([0, 1] as const).map((i) => (
                        <SourceTableEditor
                          key={i}
                          side={i === 0 ? "Left" : "Right"}
                          table={recipe.external?.[i] ?? emptyTable()}
                          change={(t) => setTable(i, t)}
                        />
                      ))}
                    </div>
                  </>
                )}
                <div className="ruleFields">
                  {[...sourceFields[pair], ...commonFields].map((f) => (
                    <label key={f.key}>
                      {f.question}
                      <select
                        value={recipe.options[f.key]}
                        onChange={(e) => setOption(f.key, e.target.value)}
                      >
                        {f.key === "period" &&
                          recipe.options.period &&
                          !f.options.some(([key]) => key === recipe.options.period) && (
                            <option value={recipe.options.period}>
                              Requested period · {recipe.options.period}
                            </option>
                          )}
                        {f.options.map(([id, text]) => (
                          <option value={id} key={id}>
                            {text}
                          </option>
                        ))}
                      </select>
                      {f.help && <small>{f.help}</small>}
                    </label>
                  ))}
                  {pair === "county" && (
                    <label>
                      Which monitoring area?
                      <select
                        value={recipe.options.state || ""}
                        onChange={(e) => setOption("state", e.target.value)}
                      >
                        <option value="">All monitored areas</option>
                        {states.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </section>
              {(pair !== "custom" || b) && (
                <CohortConditions
                  key={pair}
                  recipe={recipe}
                  change={(criteria) => setRecipe((r) => ({ ...r, criteria }))}
                />
              )}
              {b && <EvidenceQueue key={pair} build={b} update={update} />}
            </div>
            <aside className="editionSide">
              <section className="joinPreview" aria-label="Edition preview">
                <p className="eyebrow">Edition preview</p>
                <h2>{pairNames[pair]}</h2>
                {b ? (
                  <>
                    <div className="flowCounts" aria-live="polite">
                      <div>
                        <strong>{b.input.toLocaleString("en-US")}</strong>
                        <span>Input rows¹</span>
                      </div>
                      <b>→</b>
                      <div>
                        <strong>{b.included.length.toLocaleString("en-US")}</strong>
                        <span>Export rows</span>
                      </div>
                    </div>
                    <p className="smallMethod">¹ Left source, before your rules.</p>
                    {recipe.criteria && (
                      <p className="criteriaImpact" aria-live="polite">
                        {b.beforeConditions.toLocaleString("en-US")} candidates before row
                        conditions · {b.rows.length.toLocaleString("en-US")} qualify.
                      </p>
                    )}
                    <div className="coverageBar" aria-hidden="true">
                      <i style={{ width: (100 * b.matchedCount) / Math.max(1, b.input) + "%" }} />
                    </div>
                    <dl className="buildStats">
                      <div>
                        <dt>Matched candidates</dt>
                        <dd>{b.matchedCount}</dd>
                      </div>
                      <div>
                        <dt>Eligible rows with gaps</dt>
                        <dd>{b.gaps}</dd>
                      </div>
                      <div>
                        <dt>Records reviewed</dt>
                        <dd>{b.reviewed}</dd>
                      </div>
                    </dl>
                    <p>{b.method}</p>
                    <div className="sourceList">
                      {b.sources.map((s) => (
                        <a target="_blank" rel="noreferrer" key={s.url} href={s.url}>
                          {s.name} ↗
                        </a>
                      ))}
                    </div>
                    <div className="previewLimits">
                      <strong>Before using these rows</strong>
                      <p>{b.caveat}</p>
                      <p>{qualityNote(b)}</p>
                    </div>
                    <small>Local join · 0 model tokens · US$0 join cost</small>
                  </>
                ) : (
                  <p className="builderNotice" role="status">
                    {result.error}
                  </p>
                )}
              </section>
              <CustomCheckout build={b} />
            </aside>
          </div>
          <footer className="releaseStrip">
            <strong>Arctic Dataset Lab</strong>
            <a href="/shop">Explore published datasets →</a>
          </footer>
        </div>
      </div>
    </main>
  );
}
