"use client";

import { useState } from "react";

export function CopyArcticSkill({ text }: { text: string }) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("SKILL.md copied.");
    } catch {
      setNotice("Use Download SKILL.md to save the instructions.");
    }
  }

  return (
    <section className="integrationSkill" aria-labelledby="skill-title">
      <div className="integrationSkillHead">
        <h2 id="skill-title">Give Codex the skill</h2>
        <div>
          <a href="/integrations/skill">Download SKILL.md ↓</a>
          <button type="button" className="primary" onClick={copy}>
            Copy SKILL.md
          </button>
        </div>
      </div>
      <p>Paste into a Codex chat, or save it in an Arctic Dataset Lab skill folder for reuse.</p>
      <pre tabIndex={0} aria-label="SKILL.md contents">
        <code>{text}</code>
      </pre>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
