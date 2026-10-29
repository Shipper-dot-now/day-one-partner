// Copies the setup skill (skills/day-one-partner-setup/SKILL.md) into
// setup-guide.ts, for the MCP server: Workers can't read the app's own
// files at runtime. setup-guide.test.ts fails when the two differ.
import { writeFileSync } from "node:fs";
import { readSkill, renderSetupGuide } from "./setup-guide-source.ts";

const output = new URL("./setup-guide.ts", import.meta.url);
writeFileSync(output, renderSetupGuide(readSkill()));
process.stdout.write(`wrote ${output.pathname}\n`);
