"use client";

import { useState } from "react";
import manifest from "../lib/retina-sample.json";

type Split = "train" | "val" | "test";
type Sample = (typeof manifest.samples)[number];
const splitNames: Record<Split, string> = {
  train: "Training",
  val: "Validation",
  test: "Test",
};
const groupSize = 6;
const formatCount = (value: number) => value.toLocaleString("en-US");

function sampleLabel(sample: Sample) {
  return splitNames[sample.split as Split] + " image " + sample.index;
}

export function RetinaExplorer() {
  const [split, setSplit] = useState<Split | "all">("all");
  const [grade, setGrade] = useState<number | "all">("all");
  const [index, setIndex] = useState(0);
  const selection = manifest.samples.filter(
    (scan) =>
      (split === "all" || scan.split === split) && (grade === "all" || scan.grade === grade),
  );
  const scan = selection[index];
  const gradeInfo = scan && manifest.grades.find((item) => item.value === scan.grade);
  const distribution = split === "all" ? manifest.counts.grades : manifest.counts.bySplit[split];
  const maxCount = Math.max(1, ...distribution);
  const groupStart = Math.floor(index / groupSize) * groupSize;
  const thumbnails = selection.slice(groupStart, groupStart + groupSize);

  function chooseGrade(value: number | "all") {
    setGrade(value);
    setIndex(0);
  }

  return (
    <>
      <header className="retinaIntro">
        <div>
          <p className="eyebrow">MedMNIST · RetinaMNIST</p>
          <h1>Retinal scans</h1>
          <p>
            Inspect original fundus images and their published diabetic retinopathy grades. Download
            the full archive with its original training, validation and test splits.
          </p>
        </div>
        <dl className="retinaStats">
          <div>
            <dt>Source images</dt>
            <dd>{formatCount(manifest.counts.total)}</dd>
          </div>
          <div>
            <dt>Grades</dt>
            <dd>{manifest.grades.length}</dd>
          </div>
          <div>
            <dt>Image size</dt>
            <dd>
              {manifest.imageWidth}×{manifest.imageHeight}
            </dd>
          </div>
        </dl>
      </header>

      <div className="retinaGrid">
        <section className="retinaGallery" aria-labelledby="gallery-title">
          <div className="retinaToolbar">
            <h2 id="gallery-title">Scan viewer</h2>
            <div className="retinaFilters">
              <label>
                Split
                <select
                  value={split}
                  onChange={(event) => {
                    setSplit(event.target.value as Split | "all");
                    setIndex(0);
                  }}
                >
                  <option value="all">All splits</option>
                  {Object.entries(splitNames).map(([key, name]) => (
                    <option value={key} key={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Grade
                <select
                  value={grade}
                  onChange={(event) =>
                    chooseGrade(event.target.value === "all" ? "all" : Number(event.target.value))
                  }
                >
                  <option value="all">All grades</option>
                  {manifest.grades.map((item) => (
                    <option value={item.value} key={item.value}>
                      {item.value} · {item.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {scan ? (
            <>
              <figure className="retinaFigure">
                <div
                  className="retinaStage"
                  aria-label="Retinal image. Use left and right arrow keys to browse."
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                      event.preventDefault();
                      setIndex((current) =>
                        Math.min(
                          selection.length - 1,
                          Math.max(0, current + (event.key === "ArrowRight" ? 1 : -1)),
                        ),
                      );
                    }
                  }}
                >
                  <img
                    className="retinaFrame"
                    src={scan.src}
                    width={manifest.imageWidth}
                    height={manifest.imageHeight}
                    alt={
                      sampleLabel(scan) +
                      ", original color fundus image. Published grade " +
                      scan.grade +
                      "."
                    }
                  />
                </div>
                <figcaption className="retinaCaption" aria-live="polite">
                  <div>
                    <span className="retinaGrade">Grade {scan.grade}</span>
                    <strong>{gradeInfo?.label}</strong>
                  </div>
                  <span>
                    {sampleLabel(scan)} · {manifest.imageWidth} px
                  </span>
                </figcaption>
              </figure>
              <div className="retinaBrowse">
                <button
                  type="button"
                  aria-label="Previous scan"
                  onClick={() => setIndex(index - 1)}
                  disabled={index === 0}
                >
                  ←
                </button>
                <div className="retinaStrip" aria-label="Choose a scan">
                  {thumbnails.map((sample, offset) => (
                    <button
                      key={sample.id}
                      type="button"
                      aria-pressed={sample.id === scan.id}
                      aria-label={sampleLabel(sample) + ", grade " + sample.grade}
                      onClick={() => setIndex(groupStart + offset)}
                    >
                      <img src={sample.src} width="54" height="54" alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="Next scan"
                  onClick={() => setIndex(index + 1)}
                  disabled={index + 1 >= selection.length}
                >
                  →
                </button>
              </div>
              <div className="retinaViewerFooter">
                <span>
                  Preview {index + 1} of {selection.length}
                </span>
                <a href={scan.src} download={scan.id + ".webp"}>
                  Download this image ↓
                </a>
              </div>
            </>
          ) : (
            <div className="retinaEmpty" role="status">
              <p>No preview matches these filters.</p>
              <button
                onClick={() => {
                  setSplit("all");
                  chooseGrade("all");
                }}
              >
                Reset filters
              </button>
            </div>
          )}
        </section>

        <aside className="retinaSide" aria-label="Dataset evidence and downloads">
          <section className="retinaCard">
            <h2>Grade distribution</h2>
            <p>
              {split === "all" ? "All source splits" : splitNames[split] + " split"} · archive
              counts
            </p>
            <ul className="retinaDistribution">
              {manifest.grades.map((item) => (
                <li key={item.value}>
                  <button
                    type="button"
                    aria-pressed={grade === item.value}
                    onClick={() => chooseGrade(grade === item.value ? "all" : item.value)}
                  >
                    <span>
                      <span className="retinaGradeNumber">{item.value}</span> {item.label}
                    </span>
                    <strong>{formatCount(distribution[item.value] ?? 0)}</strong>
                    <span className="retinaBar" aria-hidden="true">
                      <i
                        style={{ width: (100 * (distribution[item.value] ?? 0)) / maxCount + "%" }}
                      />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="retinaFinePrint">
              Select a grade to filter the viewer. Counts describe the full source archive.
            </p>
          </section>

          <section className="retinaCard retinaDownload">
            <h2>Download the dataset</h2>
            <p>
              Image and label arrays in NPZ format ·{" "}
              {(manifest.sources.archiveBytes / 1024 / 1024).toFixed(1)} MiB
            </p>
            <a className="retinaDownloadAction" href={manifest.sources.archive}>
              Download 128 px archive ↓
            </a>
            <dl className="retinaSplits">
              {Object.entries(splitNames).map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{formatCount(manifest.counts.splits[key as Split])}</dd>
                </div>
              ))}
            </dl>
            <div className="retinaSources">
              <a href={manifest.sources.record}>Publisher record ↗</a>
              <a href="/shop/retina.csv" download>
                Label index ↓
              </a>
              <a href={manifest.sources.labels}>Label definitions ↗</a>
            </div>
            <details>
              <summary>SHA-256 and attribution</summary>
              <code>{manifest.sources.archiveSha256}</code>
              <p>
                {manifest.license.credit} <a href={manifest.license.url}>{manifest.license.name}</a>
                .
              </p>
            </details>
          </section>
        </aside>
      </div>
    </>
  );
}
