import { readFileSync } from "node:fs";

/** The skill a company's coding agent follows; the MCP guide's source. */
export function readSkill(): string {
  return readFileSync(
    new URL(
      "../../../../skills/day-one-partner-setup/SKILL.md",
      import.meta.url,
    ),
    "utf8",
  );
}

/** setup-guide.ts as the generator writes it. */
export function renderSetupGuide(skill: string): string {
  const literal = skill
    .replaceAll("\\", "\\\\")
    .replaceAll("`", "\\`")
    .replaceAll("${", "\\${");
  return `// Generated from skills/day-one-partner-setup/SKILL.md by
// \`pnpm --filter @dop/api setup-guide:generate\`. Edit the skill, not this.

/** The setup skill, as the MCP server's guide. */
export const setupGuide = \`${literal}\`;
`;
}
