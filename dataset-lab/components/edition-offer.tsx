"use client";
import { useEffect, useState } from "react";
import type { OfferSummary } from "../lib/edition-offer";
import { LabNavigation } from "./lab-navigation";
import { CustomCheckout } from "./custom-checkout";
export function EditionOffer() {
  const [offer, setOffer] = useState<OfferSummary | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController(),
      sha = new URLSearchParams(location.search).get("edition");
    if (!sha || !/^[a-f0-9]{64}$/.test(sha)) {
      setError("This buy page needs an edition link from the builder.");
      return;
    }
    setError("");
    fetch("/api/builder/order", {
      method: "POST",
      signal: abort.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", sha }),
    })
      .then(async (r) => {
        const data = (await r.json()) as OfferSummary & { error?: string };
        if (!r.ok || data.sha !== sha)
          throw Error(data.error || "The edition could not be loaded.");
        if (!abort.signal.aborted) setOffer(data);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message || "The edition could not be loaded.");
      });
    return () => abort.abort();
  }, [attempt]);
  return (
    <main className="lab buildLab">
      <div className="labFrame">
        <LabNavigation active="shop" />
        <article className="offerShell" id="lab-content" tabIndex={-1}>
          <p className="eyebrow">Arctic Dataset Lab / Dataset shop</p>
          <h1>{offer?.title || "Dataset edition"}</h1>
          {error ? (
            <div role="alert">
              <p>{error}</p>
              <button onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            </div>
          ) : !offer ? (
            <p role="status">Loading the edition…</p>
          ) : (
            <div className="offerColumns">
              <section className="workSection">
                <h2>{offer.count.toLocaleString("en-US")} rows in this edition</h2>
                <p>{offer.scope.join(" · ")}</p>
                <p>
                  {offer.description} {offer.reviewedCount} of {offer.count} rows received a review
                  decision.
                </p>
                <h3>Publishers</h3>
                <ul>
                  {offer.sourceNames.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
                <h3>Included fields</h3>
                <p>{offer.fields.map((s) => s.replace(/_/g, " ")).join(" · ")}</p>
                <h3>Before using these rows</h3>
                {offer.caveats.map((s) => (
                  <p key={s}>{s}</p>
                ))}
              </section>
              <CustomCheckout build={null} offered={{ sha: offer.sha, bytes: offer.bytes }} />
            </div>
          )}
          <a href="/builder">Create another edition →</a>
        </article>
      </div>
    </main>
  );
}
