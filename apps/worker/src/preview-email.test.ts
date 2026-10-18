import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderEmail } from "@dop/email";
import { createLogger } from "@dop/logger";
import { expect, it, vi } from "vitest";
import { createPreviewTransport } from "./preview-email.ts";

it("saves private HTML/text previews and logs no recipient or auth token", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dop-email-"));
  const logger = createLogger("worker", "silent");
  const log = vi.spyOn(logger, "info");
  const email = renderEmail({
    to: "ada@example.test",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    template: {
      kind: "verification",
      name: "Ada",
      actionUrl: "https://example.test/verify?token=private-token",
    },
  });
  try {
    await createPreviewTransport(logger, directory).send(email);
    const files = await readdir(directory);
    expect(files).toHaveLength(2);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    for (const file of files) {
      const path = join(directory, file);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      expect(await readFile(path, "utf8")).toBe(
        file.endsWith(".html") ? email.html : email.text,
      );
    }
    expect(JSON.stringify(log.mock.calls)).toContain(directory);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /private-token|ada@example|<html/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
