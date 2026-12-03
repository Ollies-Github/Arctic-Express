"use strict";
const $ = (id) => document.getElementById(id);
const spec = {
  mri: {
    name: "Brain MRI",
    title: "ON-Harmony",
    type: "Structural imaging",
    release: "Release 2.0.1",
    unit: "matching participants",
    cols: ["Participant", "Session", "Scanner software"],
    why: "The participant, Achieva session and software table agree with the T1 header.",
    sources: ["OpenNeuro release", "Scanner version table"],
    prompt: "Find MRI scans and combine them with scanner software versions.",
  },
  retina: {
    name: "Retinal imaging",
    title: "IDRiD",
    type: "Diabetic retinopathy",
    release: "Pinned archive",
    unit: "matching photographs",
    cols: ["Segmentation image", "Grading image", "DR grade"],
    why: "Three training photographs share identical bytes across the two tasks. Their filenames differ.",
    sources: ["Challenge authors", "Archive used for matching"],
    prompt:
      "Find labelled DR images from June 2022 and combine them with severity grades.",
  },
  ecg: {
    name: "ECG waveforms",
    title: "PTB-XL",
    type: "Electrocardiography",
    release: "Release 1.0.3",
    unit: "matching recordings",
    cols: ["ECG ID", "Patient ID", "Statement"],
    why: "Fold 10 contains 152 AFIB-labelled recordings from 130 people. Each source link opens the 500 Hz waveform header.",
    sources: ["PhysioNet release", "SCP statement dictionary"],
    prompt: "Find ECG waveforms with atrial fibrillation labels.",
  },
  fmri: {
    name: "Visual task fMRI",
    title: "Haxby object viewing",
    type: "Functional imaging",
    release: "ds000105 · 3.0.0 · sub-1 · run 01",
    unit: "matching volumes",
    cols: ["Volume", "Start (s)", "Stimulus in acquisition window"],
    why: "Each volume spans 2.5 seconds. A label means the stimulus was displayed during part of that window. The join describes timing and does not measure a brain response.",
    sources: [
      "OpenNeuro release",
      "Stimulus event table",
      "Repetition time",
      "Original BOLD scan",
    ],
    prompt: "Combine the Haxby visual task fMRI run with its stimulus labels.",
  },
  county: {
    name: "Air quality & asthma",
    title: "Alabama counties",
    type: "Environment and public health",
    release: "2022 · CDC PLACES 2024 release",
    unit: "matching counties",
    cols: [
      "County FIPS",
      "County",
      "Adult asthma (%)",
      "Median AQI",
      "Days with AQI",
    ],
    why: "Each county pairs EPA’s median AQI with CDC’s modeled crude adult asthma prevalence for 2022. These county estimates cannot identify individual exposure or explain a diagnosis.",
    sources: ["EPA county summaries · ZIP", "CDC PLACES county estimates"],
    prompt:
      "Combine Alabama county air quality with adult asthma prevalence in 2022.",
  },
  coast: {
    name: "Coastal water levels",
    title: "The Battery",
    type: "Coastal observations",
    release: "1 June 2022 · UTC",
    unit: "matching timestamps",
    cols: ["UTC timestamp", "Observed (m)", "Predicted (m)"],
    why: "NOAA observations and tide predictions matched at six-minute intervals on 1 June at station 8518750. Both use metres relative to MLLW.",
    sources: ["NOAA observations", "NOAA tide predictions"],
    prompt: "Combine measured and predicted water levels in June 2022.",
  },
  rail: {
    name: "Finnish rail arrivals",
    title: "Rovaniemi arrivals",
    type: "Passenger rail",
    release: "December 2025 departures",
    unit: "observed arrivals",
    cols: ["Departure date", "Station", "Delay (min)"],
    why: "Atlas matched train 265’s commercial arrival to Fintraffic’s station directory and subtracted scheduled time from actual time. Positive values mean late.",
    sources: [
      "Fintraffic / Digitraffic",
      "Station directory",
      "Reuse terms",
      "CC BY 4.0",
    ],
    prompt:
      "Join train 265 arrivals at Rovaniemi to the station directory for December 2025 departures.",
  },
  wind: {
    name: "Wind energy",
    title: "Block Island",
    type: "Offshore wind",
    release: "2024 EIA inventory",
    unit: "matching turbines",
    cols: ["Turbine ID", "EIA plant ID", "Turbine capacity"],
    why: "Five turbines share plant 58035. The plant reports one generator, BIWF, rated at 30 MW.",
    sources: ["USGS turbine dictionary", "EIA generator inventory · ZIP"],
    prompt: "Join offshore turbines to the Block Island plant registry.",
  },
};
let catalog,
  topic = "mri",
  limit = 6,
  unresolved = [],
  joined = null,
  previousEvidence = null,
  evidenceRequest = 0,
  checkedRecord = null,
  checkTicket = 0,
  viewRows = [],
  pendingBrief = 0;
function element(tag, value) {
  const n = document.createElement(tag);
  if (value !== undefined) n.textContent = value;
  return n;
}
function link(label, url) {
  const a = element("a", label);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function notice(msg) {
  $("feedback").textContent = msg;
  $("feedback").hidden = !msg;
}
async function post(path, data) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Request failed.");
  return result;
}
function reset() {
  $("stimulus").value = "";
  $("snapshot").value = "2.0.1";
  $("watchresult").replaceChildren();
  $("watchrelease").checked = false;
  for (const id of ["month", "version"]) $(id).value = "";
  for (const id of ["paired", "independent", "over15", "completeyear", "ccby"])
    $(id).checked = false;
  unresolved = [];
  joined = null;
  $("csv").value = "";
  $("attachstatus").textContent = "";
  $("removejoin").hidden = true;
  limit = 6;
}
function selectTopic(key, updatePrompt = true) {
  topic = key;
  evidenceRequest++;
  $("refresh").disabled = false;
  reset();
  notice("");
  $("alternatives").replaceChildren();
  previousEvidence = null;
  $("live").replaceChildren();
  $("payment").textContent = "";
  if (updatePrompt) $("brief").value = spec[key].prompt;
  $("leftkey").options[0].text = spec[key].cols[0];
  $("leftkey").options[1].text = spec[key].cols[1];
  $("leftkey").value = "id";
  render();
}
function drawPreview() {
  const panel = $("preview");
  panel.replaceChildren();
  if (topic === "mri") {
    const img = element("img");
    img.alt = "Axial T1 slice from the first studio specimen";
    img.src = "slice-4.png";
    const inspect = element("a", "Inspect in 3D ↑");
    inspect.href = "#studio";
    inspect.className = "seevolume";
    panel.append(img, inspect);
  } else if (topic === "fmri") {
    const frame = element("div");
    frame.id = "boldframe";
    frame.setAttribute("role", "img");
    const slider = element("input");
    slider.id = "boldslider";
    slider.type = "range";
    slider.min = "0";
    slider.value = "0";
    const caption = element("output");
    caption.id = "boldcaption";
    const controls = element("label", "Inspect volume");
    controls.append(slider);
    panel.append(frame, controls, caption);
    slider.oninput = updateBoldFrame;
  } else if (topic === "coast") {
    const chart = element("canvas");
    chart.width = 520;
    chart.height = 160;
    chart.style.width = "100%";
    chart.setAttribute("role", "img");
    chart.setAttribute(
      "aria-label",
      "Measured and predicted water levels at The Battery on 1 June 2022",
    );
    const ctx = chart.getContext("2d");
    const records = catalog.records.coast;
    const values = records.flatMap((r) => [Number(r.anchor), Number(r.value)]),
      min = Math.min(...values),
      max = Math.max(...values);
    for (const [field, color] of [
      ["value", "#ffb99b"],
      ["anchor", "#9ce3d6"],
    ]) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      records.forEach((r, i) => {
        const x = 8 + (i / (records.length - 1)) * 504,
          y = 148 - ((Number(r[field]) - min) / (max - min)) * 135;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    const caption = element(
      "span",
      "Measured (mint) · predicted (peach) · metres",
    );
    caption.className = "chart-caption";
    panel.append(chart, caption);
  } else if (topic === "rail") {
    const rows = catalog.records.rail;
    const histogram = element("div");
    histogram.className = "rail-histogram";
    histogram.append(
      element("b", "Arrival delay"),
      element("small", "All observed arrivals · train 265"),
    );
    const bounds = [-Infinity, 0, 5, 15, Infinity];
    ["On time or early", "Up to 5 min", "5–15 min", "Over 15 min"].forEach(
      (label, i) => {
        const n = rows.filter(
          (r) =>
            r.delay_seconds > bounds[i] * 60 &&
            r.delay_seconds <= bounds[i + 1] * 60,
        ).length;
        const band = element("div");
        const bar = element("i");
        bar.style.width = (100 * n) / rows.length + "%";
        const track = element("span");
        track.append(bar);
        band.append(element("span", label), track, element("strong", n));
        histogram.append(band);
      },
    );
    panel.append(histogram);
  } else {
    const diag = element("div");
    diag.className = "diagram";
    const info = {
      retina: ["Segmentation ↔ Grade", "3 byte-identical image pairs"],
      county: ["EPA × CDC", "County and year"],
      ecg: ["Waveform ↔ Label", "152 recordings · 130 people"],
      wind: ["5 turbines → 1 plant", "5 × 6 MW = 30 MW"],
    }[topic];
    diag.append(element("b", info[0]), element("span", info[1]));
    panel.append(diag);
  }
}
function updateBoldFrame() {
  const slider = $("boldslider"),
    frame = $("boldframe"),
    meta = catalog.fmri_run;
  slider.disabled = !viewRows.length;
  slider.max = String(Math.max(0, viewRows.length - 1));
  frame.hidden = !viewRows.length;
  const row = viewRows[Number(slider.value)];
  if (!row) {
    $("boldcaption").textContent = "No matching volumes.";
    return;
  }
  const i = Number(row.id.slice(4)) - 1,
    n = meta.columns;
  frame.style.backgroundPosition =
    (100 * (i % n)) / (n - 1) +
    "% " +
    (100 * Math.floor(i / n)) / (Math.ceil(meta.volume_count / n) - 1) +
    "%";
  frame.setAttribute("aria-label", "Mid-axial BOLD slice for " + row.id);
  $("boldcaption").textContent =
    row.id +
    " · " +
    Number(row.anchor) +
    "–" +
    (Number(row.anchor) + meta.tr_seconds) +
    " s · " +
    row.value;
  slider.setAttribute("aria-valuetext", $("boldcaption").textContent);
}

function render() {
  const s = spec[topic];
  $("title").textContent = s.title;
  $("modality").textContent = s.type.toUpperCase();
  $("release").textContent = s.release;
  $("versions").hidden = topic !== "mri";
  $("stimulusfilter").hidden = topic !== "fmri";
  $("face-download").hidden = topic !== "fmri";
  $("licensefilter").hidden = topic !== "retina";
  $("countyfilter").hidden = topic !== "county";
  $("railfilter").hidden = topic !== "rail";
  $("monthlabel").textContent =
    topic === "rail" ? "Observed arrival month (UTC)" : "Acquisition month";
  for (const b of $("collections").children)
    b.setAttribute("aria-pressed", b.dataset.key === topic);
  const key = topic,
    old = $("preview").dataset.topic;
  if (old !== key) {
    drawPreview();
    $("preview").dataset.topic = key;
  }
  const snapshot = $("snapshot").value;
  const release = key === "mri" ? catalog.releases[snapshot] : null;
  const rows = catalog.records[key];
  let found = release
    ? rows.filter((row) => release.participants.includes(row.id))
    : rows;
  const delta = $("releasechange");
  delta.hidden = !release;
  $("watchpanel").hidden = !release;
  if (release) {
    $("release").textContent = "Release " + snapshot;
    const versions = Object.keys(catalog.releases);
    const previous = catalog.releases[versions[versions.indexOf(snapshot) - 1]];
    const software = $("version").value;
    const qualifying = found.filter(
      (row) => !software || row.value === software,
    );
    const added = previous
      ? qualifying.filter((row) => !previous.participants.includes(row.id))
          .length
      : 0;
    delta.replaceChildren(
      element("strong", "Release comparison · "),
      document.createTextNode(
        previous
          ? added +
              " qualifying participants added since " +
              versions[versions.indexOf(snapshot) - 1] +
              ". "
          : "Baseline. Software groups use the later 2.0.0 version table. ",
      ),
      link("Participant table ↗", release.source),
    );
  }
  const gaps = [...unresolved];
  let reason = s.why;
  if ($("version").value && key === "mri")
    found = found.filter((r) => r.value === $("version").value);

  if (key === "retina" && $("ccby").checked) {
    if (
      previousEvidence?.criteria?.some(
        (c) => c.field === "Stated usage terms" && c.status === "Documented",
      )
    )
      reason += " The publisher states CC BY 4.0.";
    else {
      found = [];
      gaps.push(
        "Needs confirmation: the current publisher check must document CC BY 4.0.",
      );
    }
  }

  if (key === "fmri" && $("stimulus").value) {
    const label = $("stimulus").value;
    found = found.filter((r) =>
      label === "unannotated"
        ? !r.events.length
        : r.events.some((e) => e.stimulus === label),
    );
  }
  if (key === "county" && $("completeyear").checked) {
    found = found.filter((r) => r.days_with_aqi === 365);
    reason += " Only counties with an AQI for every day of 2022 qualify.";
  }

  if (key === "rail" && $("over15").checked)
    found = found.filter((row) => row.delay_seconds > 900);

  if (key === "mri" && $("paired").checked) {
    found = [];
    reason =
      "Each person has one first-session Achieva T1 in this selection. Zero people have both requested versions here.";
  }
  if ($("independent").checked) {
    found = [];
    gaps.push(
      key === "retina"
        ? "All three matches occur in both training sets."
        : "External cohort independence requires additional provenance.",
    );
  }
  if (unresolved.length) found = [];
  if (joined) {
    const k = $("leftkey").value;
    found = found
      .filter((r) => joined.map.has(r[k]))
      .map((r) => ({ ...r, additional: joined.map.get(r[k]) }));
  }
  const month = $("month").value;
  if (month) {
    const suppliedDate = joined?.field.toLowerCase() === "acquisition_date";
    found = found.filter(
      (row) =>
        (suppliedDate ? row.additional : row.date)?.slice(0, 7) === month,
    );
    if (suppliedDate)
      gaps.push(
        found.length +
          (found.length === 1 ? " match uses" : " matches use") +
          " acquisition dates supplied by your CSV. The publisher does not verify those dates.",
      );
    else if (!found.length && key === "county")
      gaps.push(
        "Both publishers report annual county measures. A month-specific comparison needs monthly source data.",
      );
    else if (!found.length)
      gaps.push(
        "The selected source records lack verified acquisition dates for " +
          month +
          ".",
      );
  }
  viewRows = found;
  if (key === "fmri") updateBoldFrame();
  if (
    checkedRecord &&
    (checkedRecord.topic !== topic ||
      checkedRecord.release !== snapshot ||
      !found.some((r) => r.id === checkedRecord.id))
  ) {
    checkedRecord = null;
    checkTicket++;
    $("recordproof").hidden = true;
    $("recordproof").replaceChildren();
  }
  $("count").textContent = found.length;
  $("unit").textContent = s.unit;
  $("decision").textContent = gaps.length ? gaps.join(" ") : reason;
  const keyNotes = {
    mri: "One row per participant in the first Achieva session.",
    retina:
      "Exact file identity is the join key. All three are training-set matches.",
    fmri: "One row per acquired volume. Events at a window boundary belong to the window beginning there. Export includes onset, duration and overlap in seconds.",
    county:
      "Exact state, county name and year connect the two files. County FIPS comes from CDC. Counties without an EPA annual record are excluded.",
    rail: "Each departure links to one observed commercial arrival at Rovaniemi.",
    coast:
      "One station, UTC timestamp and vertical datum per row. The sample covers one day.",
    wind: "Each record is a turbine. Plant capacity is counted once.",
    ecg: "One row per ECG. One patient may contribute multiple recordings.",
  };
  $("joindesc").textContent =
    keyNotes[key] +
    (joined
      ? " Joined to " +
        joined.name +
        " by exact " +
        $("leftkey").selectedOptions[0].text +
        "."
      : "");
  const header = element("tr");
  for (const v of [...s.cols, ...(joined ? [joined.field] : []), "Evidence"])
    header.append(element("th", v));
  $("heads").replaceChildren(header);
  const out = $("rows");
  out.replaceChildren();
  for (const r of found.slice(0, limit)) {
    const tr = element("tr");
    for (const v of [
      r.id,
      r.anchor,
      r.value,
      ...(key === "county" ? [r.median_aqi, r.days_with_aqi] : []),
      ...(joined ? [r.additional] : []),
    ])
      tr.append(element("td", v));
    const td = element("td");
    td.append(link("Source ↗", r.source));
    if (key === "rail" || key === "mri") {
      const verify = element("button", "Check join");
      verify.className = "quiet row-check";
      verify.setAttribute("aria-label", "Check join for " + r.id);
      verify.onclick = () => verifyRecord(r.id);
      td.append(verify);
    }
    if (key === "mri" && ["sub-03286", "sub-10975"].includes(r.id)) {
      const inspect = element("a", "View in 3D");
      inspect.href = "#studio";
      inspect.className = "viewrow";
      inspect.onclick = () => {
        const sel = $("scanselect");
        if (!sel.disabled && sel.value !== r.id) {
          sel.value = r.id;
          sel.dispatchEvent(new Event("change"));
        }
      };
      td.append(inspect);
    }
    tr.append(td);
    out.append(tr);
  }
  if (!found.length) {
    const td = element("td", "No verified matches under these requirements.");
    td.colSpan = header.children.length;
    const tr = element("tr");
    tr.append(td);
    out.append(tr);
  }
  $("more").hidden = found.length <= limit;
  $("sources").replaceChildren(
    ...catalog.sources[key].map((url, i) => link(s.sources[i] + " ↗", url)),
  );
}
function showReceipt(panel, receipt) {
  panel.replaceChildren(element("h4", receipt.status + " · " + receipt.id));
  const fields = element("dl");
  for (const [k, v] of Object.entries(receipt.fields))
    fields.append(element("dt", k), element("dd", String(v)));
  panel.append(fields);
  for (const [title, url] of Object.entries(receipt.sources))
    panel.append(link(title + " ↗", url));
  panel.append(
    element("small", "One public record · Checked " + receipt.checked_utc),
  );
}
async function verifyRecord(id) {
  const panel = $("recordproof");
  const ticket = ++checkTicket;
  const release = $("snapshot").value;
  checkedRecord = { topic, release, id };
  panel.hidden = false;
  panel.textContent = "Comparing both publisher records for " + id + "…";
  panel.scrollIntoView({ block: "center" });
  try {
    const receipt = await post("/api/record-evidence", { topic, release, id });
    apiUsage.keen += receipt.completed_fetches;
    refreshUsage();
    if (ticket !== checkTicket) return;
    checkedRecord.receipt = receipt;
    showReceipt(panel, receipt);
  } catch (e) {
    if (ticket === checkTicket) panel.textContent = e.message;
  }
}
function report() {
  return {
    collection: topic,
    vendor_questions: [
      ...unresolved,
      ...($("month").value && !["rail", "coast"].includes(topic)
        ? ["Can you document acquisition dates for the requested month?"]
        : []),
      ...($("independent").checked
        ? ["Can you document participant independence from the training set?"]
        : []),
      "Which terms permit the intended use and redistribution of derived records?",
    ],
    source_version: topic === "mri" ? $("snapshot").value : spec[topic].release,
    snapshot_source:
      topic === "mri" ? catalog.releases[$("snapshot").value].source : null,
    requirements: {
      month: $("month").value,
      ...(topic === "fmri" ? { stimulus: $("stimulus").value } : {}),
      ...(topic === "retina" ? { require_cc_by: $("ccby").checked } : {}),
      ...(topic === "county"
        ? { full_aqi_year: $("completeyear").checked }
        : {}),
      ...(topic === "rail"
        ? {
            delay_over_seconds: $("over15").checked ? 900 : null,
            month_basis: "actual arrival UTC",
          }
        : {}),
      version: $("version").value,
      paired: $("paired").checked,
      independent: $("independent").checked,
      unresolved,
    },
    decision: $("decision").textContent,
    join: joined
      ? {
          filename: joined.name,
          key: $("leftkey").value,
          attribute: joined.field,
        }
      : null,
    ...(topic === "rail"
      ? {
          attribution:
            "Fintraffic / Digitraffic, CC BY 4.0. Atlas joined station metadata and calculated delays from published UTC timestamps.",
        }
      : {}),
    ...(topic === "fmri" ? { run_metadata: catalog.fmri_run } : {}),
    records: viewRows,
    sources: catalog.sources[topic],
    discovery: previousEvidence,
    ...(checkedRecord?.receipt ? { sample_check: checkedRecord.receipt } : {}),
  };
}
function download(data, name) {
  const a = element("a");
  const handle = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.href = handle;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(handle), 5000);
}
function csvRows(text) {
  const result = [];
  let row = [],
    cell = "",
    quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      if (quoted && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" && !quoted) {
      row.push(cell.replace(/\r$/, ""));
      result.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw Error("CSV has an unclosed quote.");
  if (cell.length || row.length) {
    row.push(cell.replace(/\r$/, ""));
    result.push(row);
  }
  return result;
}
const conversation = [];
const apiUsage = {
  calls: 0,
  input: 0,
  output: 0,
  cached: 0,
  usd: 0,
  unpriced: 0,
  keen: 0,
};
const dollars = (n) => "$" + n.toFixed(6);
function refreshUsage() {
  const u = apiUsage;
  $("usagetotal").textContent =
    u.calls +
    " model calls · " +
    dollars(u.usd) +
    " estimated" +
    (u.unpriced ? " + unpriced calls" : "");
  $("usagebreakdown").textContent =
    "Successful replies in this tab · " +
    u.input +
    " input · " +
    u.output +
    " output · " +
    u.cached +
    " cache tokens.";
  $("keenusage").textContent =
    "Keenable · " +
    u.keen +
    " completed web calls in this tab. Provider charges unavailable.";
}
function addUsage(u) {
  if (!u) return;
  apiUsage.calls++;
  apiUsage.input += u.input_tokens || 0;
  apiUsage.output += u.output_tokens || 0;
  apiUsage.cached += (u.cache_read_tokens || 0) + (u.cache_write_tokens || 0);
  if (Number.isFinite(u.estimated_usd)) apiUsage.usd += u.estimated_usd;
  else apiUsage.unpriced++;
  refreshUsage();
}
function chatContext() {
  const state = report();
  return {
    recent_questions: conversation.slice(-3),
    current_collection: topic,
    release: state.source_version,
    requirements: state.requirements,
    matched_records: viewRows.length,
    unit: spec[topic].unit,
    // Uploaded CSV values, filenames, headers and row data stay local.
    local_join_active: Boolean(joined),
    decision: joined ? "A local CSV join is active." : state.decision,
  };
}
function beginTurn(question) {
  const turn = element("article");
  turn.className = "turn";
  const label = element("span", "YOU");
  label.className = "reader";
  const status = element("p", "Reading your question…");
  turn.append(label, element("p", question), element("b", "Atlas"), status);
  $("transcript").append(turn);
  turn.scrollIntoView({ block: "nearest" });
  return { turn, status };
}
function finishTurn(entry, question, f, local) {
  const snapshot = report();
  const criteria = [
    spec[topic].name,
    f.version ? "software " + f.version : "",
    f.month || "",
    f.stimulus || "",
    f.require_cc_by ? "publisher-stated CC BY 4.0" : "",
    f.full_aqi_year ? "365 days with AQI" : "",
    f.over_15_minutes ? "over 15 minutes late" : "",
    f.paired ? "paired participants" : "",
    f.independent ? "independent cohort" : "",
    ...(f.unresolved || []),
  ].filter(Boolean);
  entry.status.textContent = !viewRows.length
    ? "I could not verify a record that satisfies all of these requirements."
    : f.intent === "explain" && f.reply
      ? f.reply
      : "I matched on " + criteria.join(" · ") + ".";
  entry.turn.append(
    element(
      "b",
      viewRows.length + " " + spec[topic].unit + " · " + spec[topic].title,
    ),
    element("p", snapshot.decision),
  );
  if (topic === "retina" && f.require_cc_by && previousEvidence)
    entry.turn.append(
      link("Read the publisher’s license statement ↗", previousEvidence.url),
    );
  if (viewRows.length) {
    const matches = element("details");
    const sample = snapshot.records.slice(0, 5);
    matches.append(
      element(
        "summary",
        "Inspect " +
          sample.length +
          (sample.length === 1 ? " record" : " records"),
      ),
    );
    for (const row of sample) {
      const rowLine = element("p");
      rowLine.append(
        link(row.id, row.source),
        document.createTextNode(
          " · " +
            row.anchor +
            " · " +
            row.value +
            (topic === "rail"
              ? " min"
              : topic === "county"
                ? "% adult asthma · median AQI " + row.median_aqi
                : ""),
        ),
      );
      matches.append(rowLine);
    }
    entry.turn.append(matches);
  }
  const take = element("button", "Export these matches ↓");
  take.className = "quiet";
  take.onclick = () =>
    download(snapshot, snapshot.collection + "-manifest.json");
  entry.turn.append(take);
  const attach = element("button", "Join a CSV");
  attach.className = "quiet chatjoin";
  attach.onclick = () => {
    if (topic !== snapshot.collection) {
      attach.textContent =
        "Select " + spec[snapshot.collection].name + " first";
      return;
    }
    const panel = $("csv").closest("details");
    panel.open = true;
    panel.scrollIntoView({ block: "center" });
    $("leftkey").focus({ preventScroll: true });
  };
  entry.turn.append(attach);
  conversation.push(question);
  entry.turn.append(
    element(
      "small",
      local ? "Saved example · 0 model tokens · $0" : usageLabel(f.usage),
    ),
  );
  $("transcript").scrollTop = $("transcript").scrollHeight;
}
function usageLabel(u) {
  if (!u) return "Provider usage unavailable";
  const cache = (u.cache_read_tokens || 0) + (u.cache_write_tokens || 0);
  return (
    u.model +
    " · " +
    (u.input_tokens ?? "unknown") +
    " in / " +
    (u.output_tokens ?? "unknown") +
    " out" +
    (cache ? " / " + cache + " cache" : "") +
    " · " +
    (Number.isFinite(u.estimated_usd)
      ? dollars(u.estimated_usd) + " estimated"
      : "cost unavailable")
  );
}

function publisherEvidence(publisher) {
  const box = document.createElement("div");
  box.append(link(publisher.title || "Publisher record", publisher.url));
  if (publisher.criteria?.length) {
    const list = element("dl");
    list.className = "publisher-criteria";
    for (const criterion of publisher.criteria) {
      const field = element("dt", criterion.field);
      field.append(element("small", criterion.status));
      const detail = element("dd", criterion.summary);
      if (criterion.excerpt) detail.append(element("q", criterion.excerpt));
      if (criterion.target)
        detail.append(
          link(
            criterion.section === "License"
              ? "Read license ↗"
              : "Publisher download ↗",
            criterion.target,
          ),
        );
      list.append(field, detail);
    }
    box.append(list);
  } else box.append(element("p", publisher.excerpt));
  box.append(element("small", "Retrieved " + publisher.retrieved));
  return box;
}

function renderPurchasedReport(report) {
  const panel = $("deliveryresult");
  const { manifest, coverage, publisher_check: publisher } = report;
  const collection = spec[manifest.collection];
  $("deliverytitle").textContent =
    (collection?.title || "Dataset") + " coverage report";
  const count = element(
    "h2",
    coverage.matching_rows + " " + (collection?.unit || "matching records"),
  );
  panel.replaceChildren(
    count,
    element("p", manifest.source_version),
    element("p", coverage.decision),
  );
  if (coverage.follow_up?.length) {
    const questions = element("ul");
    for (const q of coverage.follow_up) questions.append(element("li", q));
    panel.append(element("h3", "Questions for the data provider"), questions);
  }
  panel.append(
    element("h3", "Publisher evidence"),
    publisherEvidence(publisher),
  );
  if (report.sample_check) {
    const sample = element("section");
    sample.className = "paid-proof";
    showReceipt(sample, report.sample_check);
    panel.append(sample);
  }
  const save = element("button", "Download report and records");
  save.onclick = () =>
    download(report, manifest.collection + "-coverage-report.json");
  panel.append(save);
}

function openDelivery(token) {
  const panel = $("delivery");
  const status = $("deliverystatus");
  const retry = $("deliveryretry");
  panel.hidden = false;
  let delay = 2000;
  let checks = 0;
  async function check() {
    retry.hidden = true;
    try {
      const response = await fetch("/api/report/" + encodeURIComponent(token), {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) {
        status.textContent =
          result.error || "Order verification is unavailable.";
        retry.hidden = response.status === 404;
        return;
      }
      if (result.paid && result.report) {
        renderPurchasedReport(result.report);
        status.textContent = "Test payment verified. Your report is ready.";
        return;
      }
      if (result.status === "expired") {
        status.textContent = "This test checkout expired before payment.";
        return;
      }
      if (result.status === "source unavailable") {
        status.textContent =
          "Test payment verified. The publisher lookup failed after three attempts.";
        return;
      }
      const state = result.paid
        ? "Test payment verified. Retrieving publisher evidence."
        : "Waiting for Creem to confirm test payment.";
      if (++checks >= 10) {
        status.textContent =
          state + " You can return to this link or check again.";
        retry.hidden = false;
        return;
      }
      status.textContent = state + " This page updates automatically.";
      window.setTimeout(check, delay);
      delay = Math.min(delay * 2, 30000);
    } catch {
      status.textContent =
        "Could not reach Dataset Atlas. Check again when the local app is available.";
      retry.hidden = false;
    }
  }
  retry.onclick = () => {
    checks = 0;
    delay = 2000;
    check();
  };
  check();
}

async function init() {
  catalog = await (await fetch("catalog.json")).json();
  for (const [key, s] of Object.entries(spec)) {
    const b = element("button", s.name);
    b.dataset.key = key;
    b.append(element("small", catalog.records[key].length));
    b.onclick = () => {
      pendingBrief++;
      selectTopic(key);
    };
    $("collections").append(b);
  }
  const extra = element("details");
  extra.innerHTML =
    '<summary>Join your own CSV</summary><p>Choose two columns: an exact key, then the attribute to attach. Files stay in this browser. Name a date column acquisition_date (YYYY-MM-DD) to filter by your own acquisition dates.</p><label for="leftkey">Match first column to</label><select id="leftkey"><option value="id"></option><option value="anchor"></option></select><label for="csv">Two-column CSV</label><input id="csv" type="file" accept=".csv,text/csv"><p id="attachstatus" role="status"></p><button class="quiet" id="removejoin" hidden>Remove CSV</button>';
  $("evidence").before(extra);
  $("csv").onchange = async () => {
    const file = $("csv").files[0];
    if (!file) return;
    const start = topic;
    joined = null;
    try {
      if (file.size > 2e6) throw Error("Use a CSV under 2 MB.");
      const [head, ...rows] = csvRows(await file.text());
      if (start !== topic) return;
      if (head?.length !== 2 || !head.every(Boolean) || !rows.length)
        throw Error("Use a header and two columns of data.");
      const map = new Map();
      for (const cells of rows) {
        if (cells.length !== 2 || !cells[0] || map.has(cells[0]))
          throw Error("Each CSV key must be present and unique.");
        if (!cells[1].trim())
          throw Error("Each joined attribute must have a value.");
        if (head[1].toLowerCase() === "acquisition_date") {
          const date = cells[1];
          const parsed = new Date(date + "T00:00:00Z");
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            Number.isNaN(parsed.getTime()) ||
            parsed.toISOString().slice(0, 10) !== date
          )
            throw Error("Use valid acquisition dates formatted YYYY-MM-DD.");
        }
        map.set(cells[0], cells[1]);
      }
      joined = { name: file.name, map, field: head[1] };
      $("attachstatus").textContent = map.size + " unique keys loaded.";
    } catch (e) {
      $("attachstatus").textContent = e.message;
    }
    $("removejoin").hidden = !joined;
    render();
  };
  $("removejoin").onclick = () => {
    joined = null;
    $("csv").value = "";
    $("attachstatus").textContent = "";
    $("removejoin").hidden = true;
    render();
  };
  for (const id of [
    "month",
    "version",
    "snapshot",
    "independent",
    "paired",
    "over15",
    "stimulus",
    "completeyear",
    "leftkey",
  ])
    $(id).onchange = () => {
      limit = 6;
      if (id === "version" || id === "snapshot")
        $("watchresult").replaceChildren();
      if (id === "snapshot") {
        previousEvidence = null;
        $("live").replaceChildren();
      }
      render();
    };
  async function checkRelease() {
    if (topic !== "mri" || $("checkrelease").disabled) return;
    const baseline = $("snapshot").value,
      software = $("version").value;
    const current = () =>
      topic === "mri" &&
      baseline === $("snapshot").value &&
      software === $("version").value;
    $("checkrelease").disabled = true;
    $("watchresult").textContent =
      "Comparing the publisher’s tagged scan files and version table…";
    try {
      const data = await post("/api/releases", { baseline, software });
      if (!current()) return;
      const changes =
        data.added.length + data.changed.length + data.removed.length;
      const summary = changes
        ? "Review this update. "
        : "No qualifying files changed. ";
      const save = element("button", "Download rebuilt manifest");
      save.className = "quiet";
      save.onclick = () => download(data, "on-harmony-release-comparison.json");
      $("watchresult").replaceChildren(
        element(
          "p",
          summary +
            baseline +
            " → " +
            data.latest +
            " · " +
            data.added.length +
            " added, " +
            data.removed.length +
            " removed, " +
            data.changed.length +
            " modified. " +
            data.records.length +
            " match the scanner selection.",
        ),
        link("Publisher release ↗", data.release_source),
        document.createTextNode(" · "),
        save,
      );
    } catch (error) {
      if (current()) $("watchresult").textContent = error.message;
    } finally {
      $("checkrelease").disabled = false;
    }
  }
  $("checkrelease").onclick = checkRelease;
  $("watchrelease").onchange = () => {
    if ($("watchrelease").checked) checkRelease();
  };
  setInterval(() => {
    if ($("watchrelease").checked) checkRelease();
  }, 300000);
  $("reset").onclick = () => {
    pendingBrief++;
    reset();
    notice("");
    render();
  };
  $("more").onclick = () => {
    limit += 30;
    render();
  };
  $("download").onclick = () => download(report(), topic + "-manifest.json");
  async function refreshEvidence() {
    const ticket = ++evidenceRequest;
    const key = topic;
    $("refresh").disabled = true;
    previousEvidence = null;
    if (key === "retina" && $("ccby").checked) render();
    $("live").textContent = "Searching the publisher and fetching its page…";
    try {
      const e = await post("/api/evidence", {
        topic: key,
        release: $("snapshot").value,
      });
      apiUsage.keen += 2;
      refreshUsage();
      if (ticket === evidenceRequest && key === topic) {
        previousEvidence = e;
        if (key === "retina" && $("ccby").checked) render();
        $("live").replaceChildren(publisherEvidence(e));
      }
    } catch (e) {
      if (ticket === evidenceRequest && key === topic)
        $("live").textContent = e.message;
    } finally {
      if (ticket === evidenceRequest) $("refresh").disabled = false;
    }
  }
  $("refresh").onclick = refreshEvidence;
  $("ccby").onchange = () => {
    pendingBrief++;
    render();
    if ($("ccby").checked) refreshEvidence();
  };
  $("buy").onclick = async () => {
    const b = $("buy");
    b.disabled = true;
    try {
      const manifest = report();
      const result = await post("/api/checkout", {
        ...manifest,
        records: manifest.records.map((row) => row.id),
        join: manifest.join ? { key: manifest.join.key } : null,
      });
      if (result.preview) {
        $("payment").replaceChildren(
          element(
            "span",
            "US$5 one-time sandbox product. Order-linked delivery needs a Creem test API key. ",
          ),
          link("Open test checkout ↗", result.url),
        );
      } else window.location.assign(result.url);
    } catch (e) {
      $("payment").textContent = e.message;
    } finally {
      b.disabled = false;
    }
  };
  $("discover").onclick = async () => {
    const brief = $("brief").value.trim();
    if (!brief) return;
    const box = $("discovery");
    box.hidden = false;
    box.textContent = "Searching for public dataset sources…";
    $("discover").disabled = true;
    try {
      const result = await post("/api/discover", { brief });
      apiUsage.keen++;
      refreshUsage();
      box.replaceChildren(element("h3", "Dataset candidates"));
      box.append(
        element(
          "p",
          "Live search results. Each candidate still needs a matching key, access terms and record-level verification.",
        ),
      );
      for (const h of result.results) {
        const article = element("article");
        article.append(link(h.title, h.url), element("p", h.excerpt));
        box.append(article);
      }
      if (!result.results.length)
        box.append(element("p", "No sources found for this brief."));
      const close = element("button", "Close results");
      close.className = "quiet";
      close.onclick = () => (box.hidden = true);
      box.append(close);
    } catch (e) {
      box.textContent = e.message;
    } finally {
      $("discover").disabled = false;
    }
  };
  $("ask").onsubmit = async (ev) => {
    ev.preventDefault();
    const brief = $("brief").value.trim();
    if (!brief) return;
    if ($("sendchat").disabled) return;
    const stamp = ++pendingBrief;
    const exact = Object.keys(spec).find(
      (k) => spec[k].prompt.toLowerCase() === brief.toLowerCase(),
    );
    const btn = $("sendchat");
    const entry = beginTurn(brief);
    btn.disabled = true;
    try {
      const f = exact
        ? {
            topics: [exact],
            month: ["retina", "coast"].includes(exact) ? "2022-06" : "",
            unresolved: [],
          }
        : await post("/api/interpret", {
            brief,
            model: $("chatmodel").value,
            context: chatContext(),
          });
      addUsage(f.usage);
      if (stamp !== pendingBrief) {
        entry.status.textContent =
          "The workspace changed before this answer was applied.";
        entry.turn.append(element("small", usageLabel(f.usage)));
        return;
      }
      if (!f.topics?.length || !spec[f.topics[0]]) {
        entry.status.textContent =
          f.reply || "Choose a collection to evaluate this brief.";
        entry.turn.append(element("small", usageLabel(f.usage)));
        return;
      }
      const applyTopic = async (k) => {
        if (exact || k !== topic) selectTopic(k, false);
        else $("alternatives").replaceChildren();
        $("month").value = f.month || "";
        $("version").value = k === "mri" ? f.version || "" : "";
        $("stimulus").value = k === "fmri" ? f.stimulus || "" : "";
        $("ccby").checked = k === "retina" && !!f.require_cc_by;
        $("paired").checked = k === "mri" && !!f.paired;
        $("completeyear").checked = k === "county" && !!f.full_aqi_year;
        $("over15").checked = k === "rail" && !!f.over_15_minutes;
        $("independent").checked = !!f.independent;
        unresolved = [...(f.unresolved || [])];
        if (k !== "retina" && f.require_cc_by)
          unresolved.push(
            "Publisher-stated CC BY 4.0 needs confirmation for this collection.",
          );
        notice(
          (exact ? "Preset applied. " : "Anthropic interpreted the brief. ") +
            "Review the requirements before exporting.",
        );
        if (f.topics.length > 1) {
          const group = $("alternatives");
          group.append(element("span", "Evaluate an alternative: "));
          for (const choice of f.topics.filter((x) => spec[x])) {
            const option = element("button", spec[choice].name);
            option.className = "quiet";
            option.disabled = choice === k;
            option.onclick = () => applyTopic(choice);
            group.append(option);
          }
        }
        render();
        if ($("ccby").checked) await refreshEvidence();
      };
      await applyTopic(f.topics[0]);
      if (stamp !== pendingBrief) {
        entry.status.textContent =
          "The workspace changed before this answer was applied.";
        return;
      }
      finishTurn(entry, brief, f, !!exact);
      $("brief").value = "";
      $("brief").placeholder = "Ask a follow-up or describe another dataset…";
    } catch (e) {
      entry.status.textContent = e.message;
      entry.turn.append(element("small", "No usage receipt returned."));
    } finally {
      btn.disabled = false;
    }
  };
  $("newchat").onclick = () => {
    pendingBrief++;
    conversation.length = 0;
    $("transcript").replaceChildren();
    selectTopic("mri", false);
    $("brief").value = "";
    $("brief").focus();
  };
  for (const button of document.querySelectorAll("[data-brief]"))
    button.onclick = () => {
      $("brief").value = button.dataset.brief;
      $("brief").focus();
    };
  $("brief").onkeydown = (event) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !$("sendchat").disabled
    ) {
      event.preventDefault();
      $("ask").requestSubmit();
    }
  };
  refreshUsage();
  const initial = location.hash.slice(1);
  selectTopic(Object.hasOwn(spec, initial) ? initial : "mri");
  if (!reportToken && Object.hasOwn(spec, initial))
    $("cohorts").scrollIntoView();
  else $("brief").value = "";
}
const reportToken = new URLSearchParams(location.search).get("report");
if (reportToken) openDelivery(reportToken);
init().catch(() =>
  notice(
    "The saved collection manifest could not be loaded. Reload the local workbench.",
  ),
);
