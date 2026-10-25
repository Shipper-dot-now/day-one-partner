import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next.ts";

describe("safeNext", () => {
  it.each([
    "/",
    "/workspaces/ws_1/settings/stripe",
    "/invitations/inv_1?from=email",
  ])("keeps the same-site path %s", (path) => {
    expect(safeNext(path)).toBe(path);
  });

  it.each([
    ["no parameter", null],
    ["an empty value", ""],
    ["an absolute URL", "https://evil.example/login"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash host", "/\\evil.example"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a relative path", "workspaces"],
    ["a tab hiding a second slash", "/\t/evil.example"],
    ["a newline hiding a second slash", "/\n/evil.example"],
    ["an encoded-looking host", "/\u0000/evil.example"],
    ["a backslash later on", "/workspaces\\..\\evil"],
  ])("falls back to / for %s", (_, next) => {
    expect(safeNext(next)).toBe("/");
  });
});
