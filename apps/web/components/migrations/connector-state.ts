import type { Schemas } from "@dop/api-client";
export function programNeedsConfirmation(
  program: Schemas["MigrationConnectorStatus"]["programs"][number],
) {
  if (program.destinationProgramId) return false;
  return !program.rule?.attribution || program.issues.length > 0;
}
