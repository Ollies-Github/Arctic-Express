"use strict";

const byId = (id) => document.getElementById(id);
const storageKey = "atlas-county-comparison-v1";
// Independently checked against EPA annual_aqi_by_county_2022 and the
// crude (CrdPrv) county rows in CDC PLACES fu4u-a9bh, observation year 2022.
const reference = {
  "01073": [54, 10.5],
  "01089": [48, 9.9],
  "01103": [47, 10.3],
};
const modes = ["Publisher files", "Atlas and publisher files"];
function newComparison() {
  const first = crypto.getRandomValues(new Uint8Array(1))[0] % 2;
  return { order: [first, 1 - first], attempts: [], started: null, draft: "" };
}
let state = JSON.parse(sessionStorage.getItem(storageKey)) || newComparison();

function persist() {
  sessionStorage.setItem(storageKey, JSON.stringify(state));
}

function parseRows(text) {
  const rows = {};
  if (!text.trim()) return rows;
  for (const [index, line] of text.trim().split(/\r?\n/).entries()) {
    const cells = line.split(",").map((s) => s.trim());
    if (
      cells.length !== 3 ||
      !/^\d{5}$/.test(cells[0]) ||
      !cells.slice(1).every((s) => /^\d+(?:\.\d+)?$/.test(s))
    ) {
      throw Error(
        "Line " +
          (index + 1) +
          " needs a five-digit FIPS code and two numbers.",
      );
    }
    const [code, aqi, asthma] = cells;
    if (Object.hasOwn(rows, code))
      throw Error("County " + code + " appears twice.");
    rows[code] = [Number(aqi), Number(asthma)];
  }
  return rows;
}

function score(rows) {
  const omitted = Object.keys(reference).filter(
    (code) => !Object.hasOwn(rows, code),
  );
  const extra = Object.keys(rows).filter(
    (code) => !Object.hasOwn(reference, code),
  );
  const wrongValues = [];
  for (const [code, fields] of Object.entries(rows)) {
    if (!Object.hasOwn(reference, code)) continue;
    fields.forEach((value, i) => {
      if (value !== reference[code][i])
        wrongValues.push({
          code,
          field: i === 0 ? "median AQI" : "crude asthma prevalence",
          submitted: value,
          expected: reference[code][i],
        });
    });
  }
  return {
    omitted,
    extra,
    wrongValues,
    correct: !(omitted.length || extra.length || wrongValues.length),
  };
}
function output(parent, tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
}
function displayResults() {
  const box = byId("scores");
  box.replaceChildren();
  for (const attempt of state.attempts) {
    const { correct, omitted, extra, wrongValues } = score(attempt.rows);
    output(box, "h3", attempt.mode);
    output(
      box,
      "p",
      (attempt.elapsedMs / 1000).toFixed(1) +
        " seconds · " +
        (correct ? "Exact shortlist" : "Shortlist needs correction"),
    );
    if (omitted.length)
      output(box, "p", "Missing counties: " + omitted.join(", "));
    if (extra.length)
      output(box, "p", "Ineligible counties included: " + extra.join(", "));
    for (const w of wrongValues)
      output(
        box,
        "p",
        w.code +
          " · " +
          w.field +
          ": submitted " +
          w.submitted +
          ", expected " +
          w.expected,
      );
  }
  output(
    box,
    "small",
    "Elapsed time runs from opening the brief to first submission. These two observations include each person’s research and data entry.",
  );
}
function render() {
  const n = state.attempts.length,
    active = state.started !== null;
  byId("begin").hidden = active || n === 2;
  byId("begin").textContent = n
    ? "Start second attempt"
    : "Start first attempt";
  byId("instructions").hidden = active || n === 2;
  byId("task").hidden = !active;
  byId("results").hidden = n !== 2;
  byId("rows").value = state.draft;
  byId("openatlas").hidden = state.order[n] !== 1;
  byId("progress").textContent =
    n === 2
      ? "Both attempts are complete."
      : active
        ? "Attempt " +
          (n + 1) +
          " of 2 · " +
          modes[state.order[n]] +
          " · Timer running"
        : n === 1
          ? "First answer saved. Hand this tab to a second person who has not seen the brief or results."
          : "";
  if (n === 2) displayResults();
}
byId("begin").onclick = () => {
  state.started = Date.now();
  persist();
  render();
  byId("briefheading").focus();
};
byId("rows").oninput = () => {
  state.draft = byId("rows").value;
  persist();
};
byId("answer").onsubmit = (event) => {
  event.preventDefault();
  if (state.started === null) return;
  let rows;
  try {
    rows = parseRows(byId("rows").value);
  } catch (error) {
    byId("invalid").textContent = error.message;
    return;
  }
  const ended = Date.now();
  state.attempts.push({
    mode: modes[state.order[state.attempts.length]],
    startedUtc: new Date(state.started).toISOString(),
    endedUtc: new Date(ended).toISOString(),
    elapsedMs: ended - state.started,
    rows,
  });
  state.started = null;
  state.draft = "";
  byId("invalid").textContent = "";
  persist();
  render();
};
byId("save").onclick = () => {
  const artifact = {
    brief: byId("task").querySelector("p").textContent,
    method:
      "Two first submissions, one per workflow; participant independence is facilitator-reported.",
    reference,
    sources: [
      ...document.querySelectorAll(".comparison-links a:not(#openatlas)"),
    ].map((a) => a.href),
    attempts: state.attempts.map((a) => ({ ...a, score: score(a.rows) })),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(artifact, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "county-sourcing-comparison.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
render();
