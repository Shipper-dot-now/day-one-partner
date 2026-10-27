import type { SourceProgram } from "@dop/db";

/** Existing customer attribution stays intact; new clicks use the shown default. */
export function withAttributionDefault(
  program: SourceProgram,
  confirmed: "first_click" | "last_click" | null,
): SourceProgram {
  if (!program.rule) return program;
  return {
    ...program,
    rule: {
      ...program.rule,
      attribution: confirmed ?? program.rule.attribution ?? "last_click",
    },
    issues: program.issues.filter(
      (issue) => !issue.startsWith("Rewardful does not expose"),
    ),
  };
}
