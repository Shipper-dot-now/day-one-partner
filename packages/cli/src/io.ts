import type { Env } from "./config.ts";
import { type Loopback, openBrowser, startLoopback } from "./loopback.ts";

type Writable = { write(text: string): unknown };

/**
 * Everything the CLI touches outside itself, so tests run the whole thing
 * without a network, a browser or a terminal.
 */
export type Io = {
  env: Env;
  stdin: NodeJS.ReadableStream & { isTTY?: boolean };
  stdout: Writable;
  stderr: Writable;
  fetch: typeof fetch;
  openBrowser(url: string): void;
  startLoopback(): Promise<Loopback>;
  /** How long `dop login` waits for the browser, in milliseconds. */
  loginTimeoutMs: number;
};

export function defaultIo(): Io {
  return {
    env: process.env,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    fetch: globalThis.fetch,
    openBrowser,
    startLoopback,
    loginTimeoutMs: 10 * 60_000,
  };
}

export async function readStdin(stdin: Io["stdin"]): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
