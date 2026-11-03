import type { SourceProgram } from "@dop/db";

/**
 * A campaign's first- or last-click setting where the source's API doesn't
 * say (Rewardful): the owner's choice if they made one, otherwise first
 * click, Rewardful's own default for new campaigns, which the summary shows
 * so the switch stays one click. Existing customers' attribution isn't
 * affected; it decides only new clicks.
 */
export function withConfirmedAttribution(
  program: SourceProgram,
  confirmed: "first_click" | "last_click" | null,
): SourceProgram {
  if (!program.rule) return program;
  return {
    ...program,
    rule: {
      ...program.rule,
      attribution: confirmed ?? program.rule.attribution ?? "first_click",
    },
    issues: program.issues.filter(
      (issue) => !issue.startsWith("Rewardful does not expose"),
    ),
  };
}
