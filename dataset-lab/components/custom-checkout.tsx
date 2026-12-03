"use client";
import { useEffect, useRef, useState } from "react";
import { digest, serialize, type Build } from "../lib/dataset-builder";
type Receipt = { claim: string; order: string; sha: string; url?: string };
const prefix = "arctic-ordered-edition-2:";
const isReceipt = (x: unknown): x is Receipt =>
  !!x &&
  typeof x === "object" &&
  /^[a-f0-9]{64}$/.test(String((x as Receipt).claim)) &&
  /^[a-f0-9]{40}$/.test(String((x as Receipt).order));
function readReceipt(key: string): Receipt | null {
  try {
    const x = JSON.parse(localStorage.getItem(prefix + key) || "null");
    return isReceipt(x) ? x : null;
  } catch {
    return null;
  }
}
export function CustomCheckout({
  build,
  offered,
}: {
  build: Build | null;
  offered?: { sha: string; bytes: number };
}) {
  const [builtFile, setRelease] = useState<{ sha: string; bytes: number; build: Build } | null>(
      null,
    ),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(""),
    [recovery, setRecovery] = useState<Receipt | null>(null);
  const sending = useRef(false);
  const [shared, setShared] = useState<{ sha: string; path: string } | null>(null);
  const release = offered ? { ...offered, build: null } : builtFile;
  useEffect(() => {
    let active = true;
    setRelease(null);
    setMsg("");
    if (build)
      serialize(build)
        .then((r) => {
          if (active) setRelease({ sha: r.sha, bytes: r.bytes, build });
        })
        .catch(() => {
          if (active) setMsg("The edition could not be fingerprinted.");
        });
    return () => {
      active = false;
    };
  }, [build]);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("order");
    if (!id) return;
    const r = readReceipt(id);
    if (r && (!offered || r.sha === offered.sha)) setRecovery(r);
    else setMsg("Open the original browser to retrieve this test order.");
  }, []);
  const ready =
    !!release &&
    release.build === build &&
    (!!offered || !!build?.included.some((row) => row.matched));
  async function order() {
    if (!ready || !release || (!build && !offered) || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMsg("Reserving the exact reviewed edition…");
    try {
      let receipt = readReceipt(release.sha);
      if (!receipt) {
        const claim = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("");
        receipt = {
          claim,
          order: (await digest("arctic-order:" + claim)).slice(0, 40),
          sha: release.sha,
        };
      }
      localStorage.setItem(prefix + release.sha, JSON.stringify(receipt));
      localStorage.setItem(prefix + receipt.order, JSON.stringify(receipt));
      const response = await fetch("/api/builder/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          claim: receipt.claim,
          ...(offered ? { offer: offered.sha } : { recipe: build!.recipe }),
          sha: release.sha,
        }),
      });
      const result = (await response.json()) as {
        order: string;
        sha: string;
        url: string;
        error?: string;
      };
      if (!response.ok) throw Error(result.error || "Creem could not open this order.");
      if (result.order !== receipt.order || result.sha !== release.sha)
        throw Error("The returned order differs from this preview.");
      receipt.url = result.url;
      localStorage.setItem(prefix + receipt.order, JSON.stringify(receipt));
      setRecovery(receipt);
      setMsg("Opening Creem test checkout…");
      window.location.assign(result.url);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Creem checkout failed. Retry this same order.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function share() {
    if (!build || !ready || !release || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMsg("Saving a buy page for this edition…");
    try {
      const response = await fetch("/api/builder/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "share", recipe: build.recipe, sha: release.sha }),
      });
      const result = (await response.json()) as { sha: string; path: string; error?: string };
      if (
        !response.ok ||
        result.sha !== release.sha ||
        result.path !== "/buy?edition=" + release.sha
      )
        throw Error(result.error || "Could not create this buy page.");
      setShared({ sha: result.sha, path: result.path });
      setMsg("The edition is ready for another buyer.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not create this buy page.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function deliver() {
    if (!recovery || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/builder/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "download", claim: recovery.claim, order: recovery.order }),
      });
      if (!response.ok) {
        const e = (await response.json()) as { error?: string };
        throw Error(e.error || "Order could not be verified.");
      }
      const data = await response.text();
      if (
        (await digest(data)) !== recovery.sha ||
        response.headers.get("X-Edition-SHA256") !== recovery.sha
      )
        throw Error("File verification failed.");
      const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "arctic-" + recovery.sha.slice(0, 12) + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setMsg(
        "Creem verified the test purchase. Your downloaded file matches the checkout fingerprint.",
      );
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not verify this order.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="orderDesk" id="custom-order">
      <div>
        <p className="eyebrow">Creem test store</p>
        <h2>Order this edition</h2>
        <p>
          One JSON report with your reviewed rows, source links and join rules. The one-time sandbox
          price is US$5 including applicable tax. Real charge: US$0.
        </p>
      </div>
      {release && release.build === build && (
        <details>
          <summary>File fingerprint · {(release.bytes / 1024).toFixed(1)} KB</summary>
          <code>{release.sha}</code>
        </details>
      )}
      <button className="creemAction" disabled={!ready || busy} onClick={order}>
        Open US$5 test checkout ↗
      </button>
      {build && (
        <details className="shareEdition">
          <summary>Sell this dataset edition</summary>
          <p>
            Buyers receive this exact file, including your review notes. The page shows its row
            count, fields and source names. Each buyer starts a separate test checkout.
          </p>
          <button disabled={!ready || busy} onClick={share}>
            Create buy page
          </button>
          {shared?.sha === release?.sha && shared && (
            <p>
              <a href={shared.path} target="_blank" rel="noreferrer">
                Open this edition’s buy page ↗
              </a>
            </p>
          )}
        </details>
      )}
      {recovery && (
        <div className="receiptBox">
          <strong>Reserved edition · {recovery.sha.slice(0, 12)}</strong>
          <button disabled={busy} onClick={deliver}>
            Verify payment and download
          </button>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
