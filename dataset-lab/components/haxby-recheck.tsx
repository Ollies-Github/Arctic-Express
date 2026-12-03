"use client";
import { useRef, useState } from "react";
import release from "../lib/face-release.json";

type EventTiming = { stimulus: string; onset_seconds: number; duration_seconds: number; overlap_seconds: number };
type WindowRow = { id: string; anchor: string; events: EventTiming[]; source: string };

function compareWindows(rows: WindowRow[]) {
  const selected = rows.filter(row => row.events.some(event => event.stimulus === "face"));
  if (rows.length !== release.volumes || selected.length !== release.rows.length ||
      new Set(rows.map(row => row.id)).size !== rows.length) return false;
  return release.rows.every(expected => {
    const row = selected.find(v => v.id === expected.id);
    if (!row || row.source !== release.eventsUrl || Number(row.anchor) !== expected.start ||
        row.events.some(e => e.stimulus !== "face")) return false;
    const timings = row.events.map(e => [e.onset_seconds, e.duration_seconds, e.overlap_seconds])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return JSON.stringify(expected.events) === JSON.stringify(timings);
  });
}

export function HaxbyRecheck({ onVerified, onChecking }: { onVerified?: (matches: boolean) => void; onChecking?: (running: boolean) => void }) {
  const [verification, setVerification] = useState("");
  const [receipt, setReceipt] = useState("");
  const [checking, setChecking] = useState(false);
  const verificationLock = useRef(false);
  const [stage, setStage] = useState("");
  async function recheck() {
    if (verificationLock.current) return;
    verificationLock.current = true;
    onChecking?.(true); setReceipt("");
    setChecking(true); setStage("Requesting publisher files…"); setVerification("");
    try {
      const response = await fetch("/api/research", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh", stream: true }) });
      if (!response.ok || !response.body) throw Error("The publisher check could not start.");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "", result = "", usage = "";
      let matches = false;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        pending += chunk.value;
        const lines = pending.split("\n"); pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const item = JSON.parse(line);
          if (item.event === "error") throw Error(item.message);
          if (item.event === "stage") setStage(item.label);
          if (item.event === "result") {
            matches = compareWindows(item.data.rows);
            usage = typeof item.data.receipt === "string" ? item.data.receipt : "";
            result = matches
              ? "Match. All ten volume IDs, start times and event overlaps agree with the release."
              : "Mismatch. The publisher join differs from the fixed file. Review the sources before using it.";
          }
        }
      }
      if (!result) throw Error("The connection ended before verification finished.");
      setVerification(result); setReceipt(usage); onVerified?.(matches);
    } catch (e) {
      setVerification("Check incomplete. " + (e instanceof Error ? e.message : "Try again."));
    } finally { verificationLock.current = false; setChecking(false); onChecking?.(false); }
  }

  return <div className="publisherRecheck"><button type="button" disabled={checking} onClick={recheck}>{checking ? "Checking publisher files…" : "Recheck the join with Keenable"}</button>
    <p className="checkResult" role="status">{checking ? stage : verification}</p>{receipt && <small>{receipt}</small>}</div>;
}
