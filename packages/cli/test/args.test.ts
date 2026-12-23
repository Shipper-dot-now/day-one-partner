import { describe, expect, it } from "vitest";
import { buildToolArguments, parseArgv } from "../src/args.ts";
import { normalizeUrl, resolveConnection } from "../src/config.ts";
import { CliError } from "../src/errors.ts";
import { expandShorthandItems } from "../src/schema.ts";
import { TOOLS } from "./fake.ts";

const schema = TOOLS.find(
  (tool) => tool.name === "list_affiliates",
)?.inputSchema;

describe("parseArgv", () => {
  it("splits positionals, valued flags, bare flags and = flags", () => {
    expect(
      parseArgv([
        "list_affiliates",
        "--programId",
        "p1",
        "--verified",
        "--limit=5",
      ]),
    ).toEqual({
      positionals: ["list_affiliates"],
      flags: [
        ["programId", "p1"],
        ["verified", true],
        ["limit", "5"],
      ],
    });
  });

  it("never lets a switch swallow the command", () => {
    expect(parseArgv(["--json", "list_programs"]).positionals).toEqual([
      "list_programs",
    ]);
  });

  it("treats everything after -- as positionals and -h as help", () => {
    expect(parseArgv(["-h", "--", "--x"])).toEqual({
      positionals: ["--x"],
      flags: [["help", true]],
    });
  });
});

describe("buildToolArguments", () => {
  it("types values from the schema", () => {
    const args = buildToolArguments(
      [
        ["program-id", "p1"],
        ["limit", "20"],
        ["verified", "false"],
        ["statuses", "pending, approved"],
        ["statuses", "suspended"],
      ],
      schema,
    );
    expect(args).toEqual({
      programId: "p1",
      limit: 20,
      verified: false,
      statuses: ["pending", "approved", "suspended"],
    });
  });

  it("expands the one-required-field shorthand and accepts JSON", () => {
    expect(
      buildToolArguments([["codes", "SAVE10,SAVE20"]], schema).codes,
    ).toEqual([{ code: "SAVE10" }, { code: "SAVE20" }]);
    expect(
      buildToolArguments([["codes", '[{"code":"A","note":"n"}]']], schema)
        .codes,
    ).toEqual([{ code: "A", note: "n" }]);
    expect(expandShorthandItems({ codes: ["B"] }, schema)).toEqual({
      codes: [{ code: "B" }],
    });
  });

  it("refuses values that don't fit the type", () => {
    expect(() => buildToolArguments([["limit", "ten"]], schema)).toThrow(
      /must be a number/,
    );
    expect(() => buildToolArguments([["verified", "yes"]], schema)).toThrow(
      /true or false/,
    );
    expect(() => buildToolArguments([["limit", true]], schema)).toThrow(
      /needs a value/,
    );
  });

  it("leaves the CLI's own flags out", () => {
    expect(
      buildToolArguments(
        [
          ["json", true],
          ["no-browser", true],
          ["programId", "p"],
        ],
        schema,
      ),
    ).toEqual({ programId: "p" });
  });
});

describe("connection", () => {
  it("lets the environment's key beat a saved sign-in", () => {
    const connection = resolveConnection(
      { DOP_API_KEY: "dop_api_env" },
      {
        apiKey: "dop_api_saved",
        oauth: {
          clientId: "c",
          accessToken: "a",
          refreshToken: "r",
          expiresAt: 0,
        },
      },
    );
    expect(connection.apiKey).toBe("dop_api_env");
    expect(connection.oauth).toBeNull();
    expect(connection.url).toBe("https://app.dayonepartner.com");
  });

  it("accepts the MCP address as the instance and refuses bad ones", () => {
    expect(normalizeUrl("https://x.test/v1/mcp")).toBe("https://x.test");
    expect(normalizeUrl("https://x.test/base/")).toBe("https://x.test/base");
    expect(() => normalizeUrl("nope")).toThrow(CliError);
    expect(() => normalizeUrl("ftp://x.test")).toThrow(/Not a web address/);
  });

  it("checks DOP_TIMEOUT", () => {
    expect(resolveConnection({ DOP_TIMEOUT: "2.5" }, {}).timeoutMs).toBe(2500);
    expect(() => resolveConnection({ DOP_TIMEOUT: "-1" }, {})).toThrow(
      /DOP_TIMEOUT/,
    );
  });
});
