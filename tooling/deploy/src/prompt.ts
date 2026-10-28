import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

// Terminal prompts for the one-off setup commands (deploy:ci-token,
// deploy:preview-setup), and saving to GitHub with the gh CLI.

export const say = (line: string) => process.stdout.write(`${line}\n`);

export async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim();
}

/** Reads a line without echoing it. */
export function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  return new Promise((resolve) => {
    let value = "";
    const done = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.off("data", onData);
      process.stdout.write("\n");
      resolve(value.trim());
    };
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") process.exit(1);
        if (char === "\r" || char === "\n") return done();
        value = typed(value, char);
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

/** The line so far after one more key: backspace deletes. */
const typed = (value: string, char: string) =>
  char === "\u007f" ? value.slice(0, -1) : value + char;

/** Runs gh; `input` goes to its stdin, so a secret is never an argument. */
export function gh(args: string[], input?: string): void {
  const result = spawnSync("gh", args, {
    input,
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  });
  if (result.status !== 0)
    throw new Error(`gh ${args.slice(0, 2).join(" ")} failed`);
}
