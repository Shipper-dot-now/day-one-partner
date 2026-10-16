import { describe, expect, it } from "vitest";
import { signInErrorMessage } from "./sign-in-errors.ts";

describe("signInErrorMessage", () => {
  it("is empty without an error", () => {
    expect(signInErrorMessage(null)).toBeNull();
  });

  it("explains a known code", () => {
    expect(signInErrorMessage("account_not_linked")).toMatch(/password/);
  });

  it("falls back for codes it doesn't know", () => {
    expect(signInErrorMessage("state_mismatch")).toMatch(/try again/);
  });
});
