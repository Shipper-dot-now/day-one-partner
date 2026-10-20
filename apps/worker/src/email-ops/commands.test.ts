import { expect, it } from "vitest";
import { operatorDatabaseUrl, parseCommand } from "./commands.ts";

it("accepts only inspection or one explicit UUID retry", () => {
  expect(parseCommand(["list"])).toEqual({ kind: "list" });
  const jobId = crypto.randomUUID();
  expect(parseCommand(["retry", jobId])).toEqual({ kind: "retry", jobId });
});
it.each([
  [],
  ["retry"],
  ["retry", "all"],
  ["retry", "secret@example.test"],
  ["list", "extra"],
  ["retry", crypto.randomUUID(), "extra"],
])("rejects unsupported arguments without echoing them: %j", (...args) => {
  expect(() => parseCommand(args)).toThrow(
    "Usage: email:jobs list | email:jobs retry <job-id>",
  );
});
it("needs no provider credentials and prefers the direct database URL", () => {
  expect(
    operatorDatabaseUrl({ DATABASE_URL: "postgres://localhost/pooled" }),
  ).toBe("postgres://localhost/pooled");
  expect(
    operatorDatabaseUrl({
      DATABASE_URL: "postgres://localhost/pooled",
      DATABASE_URL_DIRECT: "postgres://localhost/direct",
    }),
  ).toBe("postgres://localhost/direct");
});
it("does not echo invalid environment values", () => {
  expect(() =>
    operatorDatabaseUrl({ DATABASE_URL: "private-connection-secret" }),
  ).toThrow("Set valid DATABASE_URL and optional DATABASE_URL_DIRECT");
});
