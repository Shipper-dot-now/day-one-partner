import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { CliError } from "./errors.ts";

const PAGE_STYLE =
  "font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;line-height:1.5";

function page(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="${PAGE_STYLE}"><h1>${title}</h1><p>${body}</p>`;
}

export type CallbackResult = { code: string; state: string };

/**
 * A one-shot HTTP server on 127.0.0.1 that catches the OAuth redirect, the
 * way `gh` and `claude` sign in. It listens on a free port the OS picks and
 * answers only its own path.
 */
export type Loopback = {
  redirectUri: string;
  waitForCallback(timeoutMs: number): Promise<CallbackResult>;
  close(): void;
};

function readCallback(requestUrl: URL): CallbackResult | { error: string } {
  const error = requestUrl.searchParams.get("error");
  if (error) {
    const description = requestUrl.searchParams.get("error_description");
    return { error: description ? `${error}: ${description}` : error };
  }
  const code = requestUrl.searchParams.get("code");
  const state = requestUrl.searchParams.get("state");
  if (!code || !state)
    return { error: "The sign-in came back without a code." };
  return { code, state };
}

export async function startLoopback(): Promise<Loopback> {
  let settle: ((result: CallbackResult | { error: string }) => void) | null =
    null;
  const outcome = new Promise<CallbackResult | { error: string }>((resolve) => {
    settle = resolve;
  });
  const server: Server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
    if (requestUrl.pathname !== "/callback") {
      response.writeHead(404).end();
      return;
    }
    const result = readCallback(requestUrl);
    const ok = !("error" in result);
    response
      .writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8" })
      .end(
        ok
          ? page(
              "Signed in",
              "You can close this tab and go back to the terminal.",
            )
          : page(
              "Sign-in didn't finish",
              "Go back to the terminal for details.",
            ),
      );
    settle?.(result);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    redirectUri: `http://127.0.0.1:${port}/callback`,
    async waitForCallback(timeoutMs) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<{ error: string }>((resolve) => {
        timer = setTimeout(
          () =>
            resolve({ error: "Timed out waiting for the browser sign-in." }),
          timeoutMs,
        );
      });
      const result = await Promise.race([outcome, timeout]);
      clearTimeout(timer);
      if ("error" in result) throw new CliError(result.error);
      return result;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** Opens the default browser. Failing is fine: the URL is printed too. */
export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url.replaceAll("&", "^&")]]
      : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // No browser here (a server or container): the printed URL still works.
  }
}
