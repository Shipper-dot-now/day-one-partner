import { describe, expect, it } from "vitest";
import { readConfig, writeConfig } from "../src/config.ts";
import type { Loopback } from "../src/loopback.ts";
import { main } from "../src/main.ts";
import { fakeMcp, testIo, URL_BASE } from "./fake.ts";

const ISSUER = `${URL_BASE}/api/auth`;

function jwt(claims: object) {
  return `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
}

/** A fake authorization server in front of the fake MCP server. */
function fakeAuth(options: { refreshWorks?: boolean } = {}) {
  const mcp = fakeMcp((call) =>
    call.auth === "Bearer expired-token" ? { status: 401 } : undefined,
  );
  const forms: Record<string, string>[] = [];
  const answer = (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Response | Promise<Response> => {
    const url = String(input);
    if (url === `${URL_BASE}/.well-known/oauth-protected-resource/v1/mcp`) {
      return Response.json({ authorization_servers: [ISSUER] });
    }
    if (url === `${URL_BASE}/.well-known/oauth-authorization-server/api/auth`) {
      return Response.json({
        authorization_endpoint: `${ISSUER}/oauth2/authorize`,
        token_endpoint: `${ISSUER}/oauth2/token`,
        registration_endpoint: `${ISSUER}/oauth2/register`,
      });
    }
    if (url === `${ISSUER}/oauth2/register`) {
      return Response.json({ client_id: "cli-client" });
    }
    if (url === `${ISSUER}/oauth2/token`) {
      const form = Object.fromEntries(new URLSearchParams(String(init?.body)));
      forms.push(form);
      if (form.grant_type === "refresh_token" && !options.refreshWorks) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      return Response.json({
        access_token: jwt({ dop_workspace: "ws_1" }),
        refresh_token: "refresh-2",
        expires_in: 3600,
      });
    }
    return mcp.fetchImpl(input, init);
  };
  const fetchImpl = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    Promise.resolve().then(() => answer(input, init))) as typeof fetch;
  return { fetchImpl, forms, mcp };
}

function fakeLoopback(state: () => string, code = "the-code"): Loopback {
  return {
    redirectUri: "http://127.0.0.1:5555/callback",
    waitForCallback: () => Promise.resolve({ code, state: state() }),
    close: () => undefined,
  };
}

describe("dop login in the browser", () => {
  it("registers, opens the browser with PKCE, swaps the code and saves tokens", async () => {
    const auth = fakeAuth();
    let opened = "";
    const { io, stderr } = testIo({
      fetch: auth.fetchImpl,
      openBrowser: (url) => {
        opened = url;
      },
      startLoopback: () =>
        Promise.resolve(
          fakeLoopback(() => new URL(opened).searchParams.get("state") ?? ""),
        ),
    });
    await main(["login"], io);
    const target = new URL(opened);
    expect(target.origin + target.pathname).toBe(`${ISSUER}/oauth2/authorize`);
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("resource")).toBe(`${URL_BASE}/v1/mcp`);
    expect(target.searchParams.get("client_id")).toBe("cli-client");
    expect(stderr.text).toContain(opened);
    const [exchange] = auth.forms;
    expect(exchange).toMatchObject({
      grant_type: "authorization_code",
      code: "the-code",
      client_id: "cli-client",
    });
    expect(exchange?.code_verifier?.length).toBeGreaterThan(40);
    const saved = readConfig(io.env);
    expect(saved.oauth?.refreshToken).toBe("refresh-2");
    expect(saved.apiKey).toBeUndefined();
  });

  it("refuses a callback for another request", async () => {
    const { io } = testIo({
      fetch: fakeAuth().fetchImpl,
      startLoopback: () => Promise.resolve(fakeLoopback(() => "forged")),
    });
    await expect(main(["login", "--no-browser"], io)).rejects.toThrow(
      /another request/,
    );
    expect(readConfig(io.env).oauth).toBeUndefined();
  });

  it("refreshes an expired token once and saves the new one", async () => {
    const auth = fakeAuth({ refreshWorks: true });
    const { io } = testIo({ fetch: auth.fetchImpl });
    writeConfig(
      {
        url: URL_BASE,
        oauth: {
          clientId: "cli-client",
          accessToken: "expired-token",
          refreshToken: "refresh-1",
          expiresAt: Date.now() + 3_600_000,
        },
      },
      io.env,
    );
    await main(["tools"], io);
    expect(auth.forms).toEqual([
      expect.objectContaining({
        grant_type: "refresh_token",
        refresh_token: "refresh-1",
      }),
    ]);
    expect(readConfig(io.env).oauth?.refreshToken).toBe("refresh-2");
  });

  it("asks to sign in again when the refresh token is gone", async () => {
    const { io } = testIo({ fetch: fakeAuth().fetchImpl });
    writeConfig(
      {
        url: URL_BASE,
        oauth: {
          clientId: "cli-client",
          accessToken: "expired-token",
          refreshToken: "revoked",
          expiresAt: 0,
        },
      },
      io.env,
    );
    await expect(main(["tools"], io)).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringMatching(/dop login/),
    });
  });
});
