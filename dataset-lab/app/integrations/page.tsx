import { CopyArcticSkill } from "../../components/copy-arctic-skill";
import { LabNavigation } from "../../components/lab-navigation";
import { arcticAgentSkill } from "../../lib/arctic-agent-skill";
import "./integrations.css";

export const metadata = {
  title: "Connect MCP | Arctic Dataset Lab",
  description:
    "Use Arctic Dataset Lab from Codex or ChatGPT to combine sources and verify dataset coverage.",
};

const tools = [
  [
    "Find datasets",
    "Search the catalogue, then inspect a release’s publisher, fields and license.",
  ],
  ["Check coverage", "Check whether a release has the required label and time window."],
  [
    "Build an edition",
    "Choose source rules, inspect joined rows and retrieve them with a stable fingerprint.",
  ],
  ["Browse retinal previews", "Get verified image links, labels and original split indices."],
  [
    "Join two CSVs",
    "Supply the source files and match fields. Keep or omit rows with missing matches.",
  ],
];

export default function Page() {
  return (
    <main className="lab integrationPage">
      <LabNavigation active="mcp" />
      <div id="lab-content" tabIndex={-1}>
        <header className="integrationIntro">
          <h1>Use the lab from Codex</h1>
          <p>
            Connect Arctic Dataset Lab under <strong>Plugins → Personal → Created by you</strong>.
            Your agent can look up a release, check the evidence and build a dataset from source
            rules.
          </p>
        </header>
        <div className="integrationGrid">
          <section className="integrationTools" aria-labelledby="tools-title">
            <h2 id="tools-title">What your agent can do</h2>
            <dl>
              {tools.map(([name, description]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
            <p className="integrationEndpoint">
              Endpoint <code>/mcp</code>
            </p>
          </section>
          <CopyArcticSkill text={arcticAgentSkill} />
        </div>
      </div>
    </main>
  );
}
