"use client";
import { useState } from "react";
import { compareRows, metricOptions, metricValue, referencesFor } from "../lib/builder-comparisons";
import type { Build, Evidence } from "../lib/dataset-builder";
import type { Comparison } from "../lib/builder-schema";
export function RecordComparison({
  build,
  row,
  saved,
  apply,
}: {
  build: Build;
  row: Evidence;
  saved?: Comparison;
  apply: (c?: Comparison) => void;
}) {
  const [open, setOpen] = useState(false),
    [selected, setSelected] = useState(saved?.field || ""),
    [reference, setReference] = useState(saved?.reference || ""),
    [op, setOp] = useState<Comparison["operation"]>(saved?.operation || "difference");
  const opts = metricOptions(build.recipe.pair, row);
  const field = opts.some(([f]) => f === selected) ? selected : opts[0]?.[0];
  const refs = open && field ? referencesFor(build.recipe.pair, row, build.rows, field) : [];
  const other = refs.find((r) => r.id === reference) ?? refs[0];
  const ratio =
    !!other &&
    metricValue(other, field) !== 0 &&
    !["temperature_c", "delay_seconds"].includes(field);
  const c: Comparison = { field, reference: other?.id || "", operation: ratio ? op : "difference" };
  const result = compareRows(build.recipe.pair, row, other, c);
  const active = saved
    ? compareRows(
        build.recipe.pair,
        row,
        build.rows.find((r) => r.id === saved.reference),
        saved,
      )
    : null;
  if (!opts.length && !saved) return null;
  return (
    <details className="comparisonBox" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Compare with another observation{saved ? " · saved" : ""}</summary>
      {open && (
        <>
          <p>
            {build.recipe.pair === "county"
              ? "Choose a county in the same state and reporting year."
              : "Choose a matched record from this edition."}{" "}
            The calculation and reference sources travel with this row.
          </p>
          <div className="comparisonFields">
            <label>
              Measure
              <select
                value={field || ""}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setReference("");
                }}
              >
                {opts.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reference record
              <select value={other?.id || ""} onChange={(e) => setReference(e.target.value)}>
                {refs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Calculation
              <select
                value={c.operation}
                onChange={(e) => setOp(e.target.value as Comparison["operation"])}
              >
                <option value="difference">Difference from reference</option>
                {ratio && <option value="ratio">Ratio to reference</option>}
              </select>
            </label>
          </div>
          {result ? (
            <p className="comparisonResult">
              {row.name} {c.operation === "ratio" ? "÷" : "minus"} {other.name}
              <strong>
                {result.value} {c.operation === "ratio" ? "÷" : "−"} {result.reference_value} ={" "}
                {result.result}
              </strong>
            </p>
          ) : (
            <p>No comparable reference is available under these rules.</p>
          )}
          <button disabled={!result} onClick={() => apply(c)}>
            Use this comparison
          </button>
          {saved && (
            <>
              <button onClick={() => apply()}>Clear saved comparison</button>
              <small role="status">
                {active
                  ? "Saved with " + active.reference_name + " · " + active.result
                  : "Saved reference unavailable under the current rules."}
              </small>
            </>
          )}
        </>
      )}
    </details>
  );
}
