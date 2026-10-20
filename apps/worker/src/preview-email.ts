import { randomUUID } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EmailTransport } from "@dop/email";
import type { Logger } from "@dop/logger";

/** Local files contain auth links: restrict permissions and log paths only. */
export function createPreviewTransport(
  logger: Logger,
  directory = fileURLToPath(new URL("../../../.logs/emails/", import.meta.url)),
): EmailTransport {
  return {
    async send(email) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await chmod(directory, 0o700);
      const id = randomUUID();
      const htmlPath = join(directory, `${id}.html`);
      await writeFile(htmlPath, email.html, { mode: 0o600, flag: "wx" });
      await writeFile(join(directory, `${id}.txt`), email.text, {
        mode: 0o600,
        flag: "wx",
      });
      logger.info(
        { transport: "preview", htmlPath },
        "email saved locally (not sent)",
      );
    },
  };
}
