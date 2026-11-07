import { describe, expect, it } from "vitest";
import { csvPlain, csvRows, csvText } from "./csv.ts";

describe("csv fields", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvText('Ada "the first", Lovelace')).toBe(
      '"Ada ""the first"", Lovelace"',
    );
    expect(csvText("two\nlines")).toBe('"two\nlines"');
    expect(csvPlain("plain")).toBe("plain");
  });

  it("keeps typed text from running as a formula", () => {
    for (const lead of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(csvText(`${lead}1+1`).replace(/^"/, "")).toMatch(/^'/);
    }
    expect(csvText('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
  });

  it("leaves our own numbers alone", () => {
    expect(csvPlain("-15.00")).toBe("-15.00");
  });

  it("ends every row with CRLF", () => {
    expect(csvRows([["a", "b"], ["c"]])).toBe("a,b\r\nc\r\n");
  });
});
