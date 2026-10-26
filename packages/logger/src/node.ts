import type { Logger } from "pino";

/**
 * Logs crashes that would otherwise kill the process silently, then exits so
 * the platform restarts it from a clean state. For long-running Node
 * processes only; Workers have no process to restart.
 */
export function exitOnFatalErrors(logger: Logger): void {
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "uncaught exception");
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "unhandled promise rejection");
    process.exit(1);
  });
}
