import { describe, expect, it } from "vitest";
import { signupEmailHash } from "./signup-email.ts";

describe("signupEmailHash", () => {
  it("matches the same address however it's written", () => {
    expect(signupEmailHash("ws_1", " Ada@Example.com ")).toBe(
      signupEmailHash("ws_1", "ada@example.com"),
    );
  });

  it("never contains the address", () => {
    expect(signupEmailHash("ws_1", "ada@example.com")).not.toContain("ada");
  });

  it("differs between workspaces", () => {
    expect(signupEmailHash("ws_1", "ada@example.com")).not.toBe(
      signupEmailHash("ws_2", "ada@example.com"),
    );
  });
});
