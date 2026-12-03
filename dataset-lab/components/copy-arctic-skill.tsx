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
    <div className="integrationSkillActions" id="skill-actions" tabIndex={-1}>
      <div className="integrationSkillButtons">
        <button type="button" className="primary integrationCopy" onClick={copy}>
          <span className="integrationCopyGlyph" aria-hidden="true" />
          Copy SKILL.md
        </button>
        <a className="integrationDownload" href="/integrations/skill">
          Download SKILL.md <span aria-hidden="true">↓</span>
        </a>
      </div>
      <p className="integrationCopyNotice" role="status">
        {notice}
      </p>
    </div>
  );
}
