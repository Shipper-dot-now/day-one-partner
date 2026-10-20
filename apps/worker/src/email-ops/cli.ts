import { createLogger } from "@dop/logger";
import { createBoss, type PgBoss } from "@dop/queue";
import { operatorDatabaseUrl, parseCommand } from "./commands.ts";
import { runEmailCommand } from "./recovery.ts";

const logger = createLogger("email-operator", "info");
let boss: PgBoss | undefined;
try {
  const command = parseCommand(process.argv.slice(2));
  boss = createBoss(operatorDatabaseUrl(process.env), "producer");
  // Do not log pg-boss errors: they may include connection information or SQL.
  boss.on("error", () => {
    logger.error("Email queue connection failed");
    process.exitCode = 1;
  });
  await boss.start();
  const jobs = await runEmailCommand(boss, command);
  logger.info(
    { jobs },
    command.kind === "list" ? "failed email jobs" : "email retry requested",
  );
} catch {
  logger.error(
    "Email operation failed; check command, database access, job state and deadline",
  );
  process.exitCode = 1;
} finally {
  if (boss) {
    try {
      await boss.stop({ graceful: false, close: true });
    } catch {
      logger.error("Email queue cleanup failed");
      process.exitCode = 1;
    }
  }
}
