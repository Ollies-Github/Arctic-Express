"use client";

import { useState } from "react";
import "./integration-workbench.css";

const examples = {
  retinal: {
    label: "Retinal scans",
    prompt: "Show me grade 4 retinal scans from the test split.",
  },
  county: {
    label: "County join",
    prompt:
      "Join Alabama air quality, diabetes and Census data. Keep counties with at least 330 monitored days.",
  },
} as const;

const scans = [
  { index: 18, src: "/retina/test-0018.webp" },
  { index: 165, src: "/retina/test-0165.webp" },
];

const counties = [
  { name: "DeKalb", medianAQI: 38, prevalence: "16.4%" },
  { name: "Etowah", medianAQI: 46, prevalence: "15.4%" },
];

type Example = keyof typeof examples;

export function IntegrationWorkbench() {
  const [selected, setSelected] = useState<Example>("retinal");
  const [copyStatus, setCopyStatus] = useState("");

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(examples[selected].prompt);
      setCopyStatus("Prompt copied.");
    } catch {
      setCopyStatus("Select the prompt to copy it.");
    }
  }

  return (
    <section className="integrationWorkbench" aria-label="Recorded MCP examples">
      <div className="workbenchHeader">
        <p>Recorded examples</p>
        <div className="workbenchChoices" role="group" aria-label="Select a dataset example">
          {(Object.keys(examples) as Example[]).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={selected === name}
              onClick={() => {
                setSelected(name);
                setCopyStatus("");
              }}
            >
              {examples[name].label}
            </button>
          ))}
        </div>
      </div>

      <div className="workbenchPrompt">
        <div className="workbenchPromptHeader">
          <span>Prompt</span>
          <button type="button" onClick={copyPrompt}>
            Copy prompt
          </button>
        </div>
        <p>{examples[selected].prompt}</p>
        <span className="workbenchCopyStatus" role="status">
          {copyStatus}
        </span>
      </div>

      <div className="workbenchResult" aria-live="polite">
        {selected === "retinal" ? (
          <>
            <div className="workbenchResultHeading">
              <h2>RetinaMNIST</h2>
              <span>Test split · Grade 4</span>
            </div>
            <div className="workbenchScans">
              {scans.map(({ index, src }) => (
                <figure key={index}>
                  <img
                    src={src}
                    width={128}
                    height={128}
                    alt={`RetinaMNIST test image ${index}, a color fundus scan with published grade 4`}
                  />
                  <figcaption>Image {index}</figcaption>
                </figure>
              ))}
            </div>
            <a className="workbenchDetail" href="/releases/retinal-scans">
              Browse retinal scans <span aria-hidden="true">↗</span>
            </a>
          </>
        ) : (
          <>
            <div className="workbenchResultHeading">
              <h2>9 matched counties</h2>
              <span>EPA · CDC · US Census</span>
            </div>
            <table className="workbenchTable" aria-label="Two of nine matched Alabama counties">
              <thead>
                <tr>
                  <th scope="col">County</th>
                  <th scope="col">Median AQI</th>
                  <th scope="col">Diabetes prevalence</th>
                </tr>
              </thead>
              <tbody>
                {counties.map(({ name, medianAQI, prevalence }) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{medianAQI}</td>
                    <td>{prevalence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <a className="workbenchDetail" href="/builder">
              Open dataset builder <span aria-hidden="true">↗</span>
            </a>
          </>
        )}
      </div>
    </section>
  );
}
