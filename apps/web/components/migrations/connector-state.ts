import type { Schemas } from "@dop/api-client";
export function programNeedsConfirmation(
  program: Schemas["MigrationConnectorStatus"]["programs"][number],
) {
  if (program.blockingReasons.length) return true;
  if (program.destinationProgramId) return false;
  return !program.rule?.attribution || program.issues.length > 0;
}

/**
 * Whether held campaigns' terms can be confirmed now: before the switch,
 * or after it while the old tool's payouts aren't confirmed off. Its saved
 * affiliates and customers then come across without reading it again.
 */
export function canConfirmProgramTerms(
  connector: Schemas["MigrationConnectorStatus"],
) {
  if (connector.status === "ready") return true;
  return (
    Boolean(connector.cutoverAt && !connector.sourceStoppedAt) &&
    ["attention", "completed"].includes(connector.status)
  );
}
