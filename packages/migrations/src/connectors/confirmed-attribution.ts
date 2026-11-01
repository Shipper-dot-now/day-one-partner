import type { SourceProgram } from "@dop/db";

/**
 * The owner's confirmed first- or last-click setting, where the source's API
 * doesn't say (Rewardful). Until they confirm, the attribution stays unknown
 * and the campaign asks: guessing would hand customers to the wrong affiliate.
 */
export function withConfirmedAttribution(
  program: SourceProgram,
  confirmed: "first_click" | "last_click" | null,
): SourceProgram {
  const attribution = confirmed ?? program.rule?.attribution ?? null;
  if (!program.rule || !attribution) return program;
  return {
    ...program,
    rule: { ...program.rule, attribution },
    issues: program.issues.filter(
      (issue) => !issue.startsWith("Rewardful does not expose"),
    ),
  };
}
