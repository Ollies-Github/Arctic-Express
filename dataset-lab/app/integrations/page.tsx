import { CopyArcticSkill } from "../../components/copy-arctic-skill";
import { IntegrationPaper } from "../../components/integration-paper";
import { IntegrationWorkbench } from "../../components/integration-workbench";
import { LabNavigation } from "../../components/lab-navigation";
import { arcticAgentSkill } from "../../lib/arctic-agent-skill";
import "./integrations.css";

export const metadata = {
  title: "Connect MCP | Arctic Dataset Lab",
  description: "Use Arctic Dataset Lab from Codex to find, verify and join research datasets.",
};

const tools = [
  ["list_datasets", "Find releases by topic or publisher."],
  ["get_dataset_card", "Inspect fields, source links and licensing."],
  ["check_dataset_coverage", "Check whether a release covers your labels and dates."],
  ["build_dataset", "Join publisher records using a preset and your filters."],
  ["join_csv_sources", "Join two CSVs by a shared key and inspect any missing matches."],
  ["list_retinal_previews", "Retrieve retinal images by published grade and split."],
];

export default function Page() {
  return (
    <main className="lab integrationPage">
      <LabNavigation active="mcp" />
      <div id="lab-content" tabIndex={-1}>
        <section className="integrationHero" aria-labelledby="integration-title">
          <IntegrationPaper />
          <div className="integrationIntro">
            <p className="eyebrow">Model Context Protocol</p>
            <h1 id="integration-title">
              Build datasets
              <br className="integrationTitleBreak" /> from Codex.
            </h1>
            <p className="integrationDeck">
              Find datasets, check their labels and dates, and join records from different
              publishers in a Codex chat.
            </p>
            <CopyArcticSkill text={arcticAgentSkill} />
            <a className="integrationSetupJump" href="#connect-steps">
              Connection steps <span aria-hidden="true">↓</span>
            </a>
          </div>
          <div className="integrationExample" id="mcp-example">
            <IntegrationWorkbench />
          </div>
        </section>

        <section className="integrationSetup" id="connect-steps" aria-labelledby="connect-title">
          <header className="integrationSectionHeader">
            <h2 id="connect-title">Connect in three steps</h2>
            <p>Teammates need a site invitation before opening the private Lab.</p>
          </header>
          <ol className="integrationInstructions">
            <li>
              <h3>Connect the plugin</h3>
              <p>
                In Codex, open <strong>Plugins → Personal → Created by you</strong> and select
                Arctic Dataset Lab.
              </p>
            </li>
            <li>
              <h3>Paste the skill</h3>
              <p>
                Copy <a href="#skill-actions">SKILL.md</a> into your chat or save it in a skill
                folder for reuse.
              </p>
            </li>
            <li>
              <h3>Ask for a dataset</h3>
              <p>
                Try a <a href="#mcp-example">sample prompt</a>, then inspect the sources and
                matching rows Codex returns.
              </p>
            </li>
          </ol>
          <details className="integrationDisclosure">
            <summary>Preview SKILL.md</summary>
            <pre tabIndex={0} aria-label="SKILL.md contents">
              <code>{arcticAgentSkill}</code>
            </pre>
          </details>
          <details className="integrationDisclosure">
            <summary>Tool names and endpoint</summary>
            <dl className="integrationToolList">
              {tools.map(([name, description]) => (
                <div key={name}>
                  <dt>
                    <code>{name}</code>
                  </dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
            <p className="integrationEndpoint">
              MCP endpoint <code>https://arctic-dataset-lab.arnz.chatgpt.site/mcp</code>
            </p>
          </details>
          <p className="integrationDiagramLink">
            <a href="https://github.com/Ollies-Github/Arctic-Express/blob/codex/arnav-arctic-lab-redesign/dataset-lab/docs/mcp-architecture.md">View the MCP architecture diagram on GitHub</a>
          </p>
        </section>
      </div>
    </main>
  );
}
