import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readConfig, writeConfig } from "../src/config.ts";
import { CliError } from "../src/errors.ts";
import { main } from "../src/main.ts";
import { VERSION } from "../src/version.ts";
import { fakeMcp, testIo } from "./fake.ts";

function savedKey(io: ReturnType<typeof testIo>["io"]) {
  writeConfig({ url: "https://dop.test", apiKey: "dop_api_saved" }, io.env);
}

describe("dop", () => {
  it("prints help and its version, which matches package.json", async () => {
    const { io, stdout } = testIo();
    await main([], io);
    expect(stdout.text).toContain("dop login");
    await main(["--version"], io);
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(VERSION).toBe(pkg.version);
    expect(stdout.text.trim().endsWith(VERSION)).toBe(true);
  });

  it("asks to sign in when there's no credential", async () => {
    const { io } = testIo();
    await expect(main(["tools"], io)).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringMatching(/dop login/),
    });
  });

  it("lists tools and shows one's help, with the destructive warning", async () => {
    const mcp = fakeMcp();
    const { io, stdout } = testIo({ fetch: mcp.fetchImpl });
    savedKey(io);
    await main(["tools"], io);
    expect(stdout.text).toMatch(
      /^get_setup_status +Read the workspace's tracker script\.$/m,
    );
    await main(["tools", "review-commission"], io);
    expect(stdout.text).toContain("can't be undone");
    expect(mcp.calls[0]?.auth).toBe("Bearer dop_api_saved");
  });

  it("calls a tool with typed flags layered over --input", async () => {
    const mcp = fakeMcp();
    const { io, stdout } = testIo({ fetch: mcp.fetchImpl });
    savedKey(io);
    await main(
      [
        "list-affiliates",
        "--input",
        '{"programId":"from-json","limit":1}',
        "--limit",
        "7",
      ],
      io,
    );
    const call = mcp.calls.find((c) => c.method === "tools/call");
    expect(call?.params).toEqual({
      name: "list_affiliates",
      arguments: { programId: "from-json", limit: 7 },
    });
    expect(stdout.text).toContain("ran");
  });

  it("refuses unknown tools and unknown arguments before calling", async () => {
    const mcp = fakeMcp();
    const { io } = testIo({ fetch: mcp.fetchImpl });
    savedKey(io);
    await expect(main(["list_affiliate"], io)).rejects.toThrow(
      /Did you mean: list_affiliates/,
    );
    await expect(
      main(["list_affiliates", "--programId", "p", "--stauts", "x"], io),
    ).rejects.toThrow(/Unknown argument "stauts"/);
    expect(mcp.calls.some((c) => c.method === "tools/call")).toBe(false);
  });

  it("exits 1 with the reasons on stdout when a tool fails", async () => {
    const mcp = fakeMcp((call) =>
      call.method === "tools/call"
        ? {
            result: {
              isError: true,
              content: [{ type: "text", text: "403 forbidden: admins only" }],
            },
          }
        : undefined,
    );
    const { io, stdout } = testIo({ fetch: mcp.fetchImpl });
    savedKey(io);
    const failure = await main(["get_setup_status"], io).catch((e) => e);
    expect(failure).toBeInstanceOf(CliError);
    expect((failure as CliError).exitCode).toBe(1);
    expect(stdout.text).toContain("admins only");
  });

  it("explains a revoked key, a locked workspace and an outage", async () => {
    for (const [status, pattern] of [
      [401, /invalid or was revoked/],
      [402, /locked until its owner pays/],
      [503, /isn't answering normally/],
    ] as const) {
      const { io } = testIo({ fetch: fakeMcp(() => ({ status })).fetchImpl });
      savedKey(io);
      await expect(main(["tools"], io)).rejects.toThrow(pattern);
    }
  });

  it("prints JSON with --json, and setup gives the guide plus the status", async () => {
    const mcp = fakeMcp((call) =>
      call.method === "tools/call"
        ? {
            result: {
              content: [{ type: "text", text: "T" }],
              structuredContent: { ok: 1 },
            },
          }
        : undefined,
    );
    const { io, stdout } = testIo({ fetch: mcp.fetchImpl });
    savedKey(io);
    await main(["whoami", "--json"], io);
    expect(JSON.parse(stdout.text)).toEqual({ ok: 1 });
    await main(["setup"], io);
    expect(stdout.text).toContain("This workspace now:");
  });

  it("logs in with an API key, checking it first", async () => {
    const mcp = fakeMcp();
    const { io, stdout } = testIo({ fetch: mcp.fetchImpl });
    await expect(main(["login", "sk_wrong"], io)).rejects.toThrow(/dop_api_/);
    await main(["login", "dop_api_new"], io);
    expect(stdout.text).toContain("Signed in with an API key");
    expect(readConfig(io.env)).toEqual({
      url: "https://dop.test",
      apiKey: "dop_api_new",
    });
    await main(["logout"], io);
    expect(readConfig(io.env)).toEqual({});
  });
});
