import { arcticAgentSkill } from "../../../lib/arctic-agent-skill";

export function GET() {
  return new Response(arcticAgentSkill, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": 'attachment; filename="SKILL.md"',
    },
  });
}
