"use client";
import { useState } from "react";
import { readTable } from "../lib/builder-csv";
import type { SourceTable } from "../lib/builder-schema";
export const emptyTable = (): SourceTable => ({ url: "", csv: "", key: "", field: "" });
export function SourceTableEditor({
  table,
  side,
  change,
}: {
  table: SourceTable;
  side: string;
  change: (t: SourceTable) => void;
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [pasteOpen, setPasteOpen] = useState(!table.csv);
  let columns: string[] = [];
  try {
    columns = readTable(table.csv).header;
  } catch {
    /* A partially entered table is editable. */
  }
  function replace(csv: string) {
    if (csv.length > 120000) {
      setMessage("Use a CSV of up to 120,000 characters.");
      return;
    }
    let key = table.key,
      field = table.field;
    try {
      const p = readTable(csv);
      if (!p.header.includes(key)) key = p.header[0];
      if (!p.header.includes(field)) field = p.header[1];
      setMessage(p.rows.length + " source rows read.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Check the CSV.");
    }
    change({ ...table, csv, key, field });
  }
  async function load() {
    setBusy(true);
    try {
      const u = new URL(table.url);
      if (u.protocol !== "https:" || u.username || u.password) throw Error();
      const response = await fetch(u, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok || Number(response.headers.get("content-length")) > 500000) throw Error();
      const reader = response.body?.getReader();
      if (!reader) throw Error();
      const decoder = new TextDecoder();
      let content = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        content += decoder.decode(value, { stream: true });
        if (content.length > 120000) {
          await reader.cancel();
          throw Error();
        }
      }
      replace(content + decoder.decode());
    } catch {
      setMessage(
        "The browser could not import this public CSV. Upload the file or paste its rows below.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sourceEditor">
      <h3>{side} source</h3>
      <label>
        Publisher URL
        <input
          type="url"
          value={table.url}
          onChange={(e) => change({ ...table, url: e.target.value })}
          placeholder="https://publisher.org/data.csv"
        />
      </label>
      <div className="sourceTools">
        <button type="button" disabled={busy || !table.url} onClick={load}>
          {busy ? "Reading CSV…" : "Read public CSV"}
        </button>
        <label className="fileButton">
          Upload CSV
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                if (f.size > 500000) setMessage("Choose a smaller source file.");
                else replace(await f.text());
              }
            }}
          />
        </label>
      </div>
      <details open={pasteOpen} onToggle={(e) => setPasteOpen(e.currentTarget.open)}>
        <summary>Paste CSV rows</summary>
        <label className="srText">{side} CSV rows</label>
        <textarea
          aria-label={side + " CSV rows"}
          value={table.csv}
          onChange={(e) => replace(e.target.value)}
          placeholder="county_id,value"
          spellCheck={false}
        />
      </details>
      {columns.length > 0 && (
        <div className="columnChoices">
          {(["key", "field"] as const).map((f) => (
            <label key={f}>
              {f === "key" ? "Match column" : "Output column"}
              <select value={table[f]} onChange={(e) => change({ ...table, [f]: e.target.value })}>
                {columns.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {message && <small role="status">{message}</small>}
    </section>
  );
}
type Hit = { title: string; url: string };
export function SourceDiscovery({
  choose,
  initialQuery = "",
}: {
  initialQuery?: string;
  choose: (side: 0 | 1, url: string) => void;
}) {
  const [query, setQuery] = useState(initialQuery),
    [hits, setHits] = useState<Hit[]>([]),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState("");
  async function search() {
    if (!query.trim() || busy) return;
    setBusy(true);
    setHits([]);
    setNote("Searching publisher pages with Keenable…");
    try {
      const res = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discover", query: query.trim() }),
      });
      const data = (await res.json()) as { error?: string; hits: Hit[]; receipt: string };
      if (!res.ok) throw Error(data.error || "Source search failed.");
      setHits(data.hits);
      setNote(data.hits.length ? data.receipt : "No publisher pages matched this request.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Source search failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="builderDiscovery">
      <summary>Find candidate sources with Keenable</summary>
      <label>
        Describe the source you need
        <input
          value={query}
          maxLength={700}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="County-level public air quality CSV, 2022"
        />
      </label>
      <button disabled={busy || !query.trim()} onClick={search}>
        {busy ? "Searching…" : "Find sources"}
      </button>
      <p role="status">{note}</p>
      {hits.map((h) => (
        <div className="discovered" key={h.url}>
          <a href={h.url} target="_blank" rel="noreferrer">
            {h.title} ↗
          </a>
          <span>
            <button onClick={() => choose(0, h.url)}>Use on left</button>
            <button onClick={() => choose(1, h.url)}>Use on right</button>
          </span>
        </div>
      ))}
    </details>
  );
}
