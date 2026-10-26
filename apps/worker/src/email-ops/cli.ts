import { createDb } from "@dop/db";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { operatorDatabaseUrl, parseCommand } from "./commands.ts";
import { runEmailCommand } from "./recovery.ts";

const logger = createLogger("email-operator", "info");
let database: ReturnType<typeof createDb> | undefined;
try {
  const command = parseCommand(process.argv.slice(2));
  database = createDb(operatorDatabaseUrl(process.env), { maxConnections: 1 });
  const jobs = await runEmailCommand(createJobQueue(database.db), command);
  logger.info(
    { jobs },
    command.kind === "list" ? "failed email jobs" : "email retry requested",
  );
} catch {
  // Not the error itself: it may include connection details or SQL.
  logger.error(
    "Email operation failed; check command, database access, job state and deadline",
  );
  process.exitCode = 1;
} finally {
  if (database) {
    try {
      await database.close();
    } catch {
      logger.error("Email queue cleanup failed");
      process.exitCode = 1;
    }
  }
}
