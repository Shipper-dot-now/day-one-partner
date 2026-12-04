import { createLogger } from "@dop/logger";
import { expect, it } from "vitest";

function capture() {
  const lines: string[] = [];
  const logger = createLogger("test", "info", {
    write: (line) => {
      lines.push(line);
    },
  });
  return { logger, text: () => lines.join("") };
}

it("never writes credentials, at the top or nested deep", () => {
  const { logger, text } = capture();
  logger.info(
    {
      token: "top-secret-1",
      err: {
        config: {
          headers: {
            authorization: "Bearer top-secret-2",
            "x-dop-proxy-secret": "top-secret-3",
          },
        },
      },
      connection: { webhookSecret: "whsec_top-secret-4" },
      response: {
        body: {
          access_token: "top-secret-5",
          refresh_token: "top-secret-6",
          client_secret: "top-secret-7",
        },
        headers: { "set-cookie": "session=top-secret-8" },
      },
      account: { credentialsCiphertext: "v1.top-secret-9" },
    },
    "something happened",
  );
  expect(text()).toContain("something happened");
  expect(text()).not.toMatch(/top-secret/);
});
