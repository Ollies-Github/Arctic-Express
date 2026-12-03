"use client";
import { useState } from "react";
import {
  conditionFields,
  normalizeCriteria,
  operators,
  type Criteria,
  type Predicate,
} from "../lib/cohort-rules";
import type { Recipe } from "../lib/builder-schema";

export function CohortConditions({
  recipe,
  change,
}: {
  recipe: Recipe;
  change: (criteria?: Criteria) => void;
}) {
  const available = conditionFields(recipe.pair, recipe.options),
    [field, setField] = useState(available[0][0]),
    [operator, setOperator] = useState<Predicate>("gte"),
    [value, setValue] = useState(""),
    [error, setError] = useState("");
  const chosen = available.some(([f]) => f === field) ? field : available[0][0],
    logic = recipe.criteria?.logic ?? "all",
    conditions = recipe.criteria?.conditions ?? [];
  const unary = operator === "missing" || operator === "present";
  function add() {
    try {
      const next = normalizeCriteria(
        { logic, conditions: [...conditions, { field: chosen, operator, value }] },
        recipe.pair,
      );
      change(next);
      setValue("");
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check this rule.");
    }
  }
  return (
    <details className="criteriaPanel">
      <summary>
        Filter rows across sources{conditions.length ? " · " + conditions.length + " applied" : ""}
      </summary>
      <p>
        Choose a measurement from either publisher. See exactly which rows qualify before ordering.
      </p>
      {conditions.length > 0 && (
        <>
          <label>
            Keep a row when it meets
            <select
              aria-label="Combine source conditions"
              value={logic}
              onChange={(e) => change({ logic: e.target.value as Criteria["logic"], conditions })}
            >
              <option value="all">Every condition</option>
              <option value="any">Any condition</option>
            </select>
          </label>
          <ul className="appliedCriteria">
            {conditions.map((c, i) => (
              <li key={i}>
                <span>
                  {available.find(([k]) => k === c.field)?.[1] ?? c.field} {operators[c.operator]}{" "}
                  {c.value}
                </span>
                <button
                  aria-label={"Remove condition " + (i + 1)}
                  onClick={() => {
                    const rest = conditions.filter((_, idx) => idx !== i);
                    change(rest.length ? { logic, conditions: rest } : undefined);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {conditions.length < 6 && (
        <>
          <div className="criteriaFields">
            <label>
              Source measurement
              <select value={chosen} onChange={(e) => setField(e.target.value)}>
                {available.map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Comparison
              <select
                aria-label="Source comparison"
                value={operator}
                onChange={(e) => setOperator(e.target.value as Predicate)}
              >
                {Object.entries(operators).map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            {!unary && (
              <label>
                Value
                <input
                  aria-label="Condition value"
                  value={value}
                  maxLength={100}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      add();
                    }
                  }}
                />
              </label>
            )}
          </div>
          <button className="conditionButton" type="button" onClick={add}>
            Apply condition
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
