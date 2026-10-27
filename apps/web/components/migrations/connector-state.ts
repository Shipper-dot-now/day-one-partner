import type { Schemas } from "@dop/api-client";
export function programNeedsConfirmation(
  program: Schemas["MigrationConnectorStatus"]["programs"][number],
) {
  if (program.blockingReasons.length) return true;
  if (program.destinationProgramId) return false;
  return !program.rule?.attribution || program.issues.length > 0;
}
