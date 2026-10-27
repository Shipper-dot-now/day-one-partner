import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

// `pnpm deploy:ci-token`: creates the Cloudflare API token GitHub deploys
// with, scoped to what the stack needs (docs/deploying.md), and saves it
// and the account id to the repository. Cloudflare only lets a Global API
// Key create tokens, so it's asked for here, hidden, and never stored.

const ZONE = "dayonepartner.com";
const API = "https://api.cloudflare.com/client/v4";

/** Account permissions: the Workers, queues, KV, Hyperdrive and state store. */
const ACCOUNT_GROUPS = [
  ["Workers Scripts Write"],
  ["Queues Write"],
  ["Workers KV Storage Write"],
  ["Hyperdrive Write"],
  ["Account Settings Read"],
  ["Secrets Store Read", "Account Secrets Store Read"],
];
/** Zone permissions: production serves the app's own domain. */
const ZONE_GROUPS = [["Workers Routes Write"], ["DNS Write"], ["Zone Read"]];

type Credentials = { email: string; key: string };

const say = (line: string) => process.stdout.write(`${line}\n`);

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim();
}

/** Reads a line without echoing it. */
function askHidden(question: string): Promise<string> {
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

async function cloudflare<T>(
  credentials: Credentials,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "X-Auth-Email": credentials.email,
      "X-Auth-Key": credentials.key,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await response.json()) as {
    success: boolean;
    result: T;
    errors?: { message: string }[];
  };
  if (!json.success) {
    const reason = json.errors?.map(({ message }) => message).join("; ");
    throw new Error(`Cloudflare refused ${path}: ${reason ?? response.status}`);
  }
  return json.result;
}

type Group = { id: string; name: string };

function pick(groups: Group[], wanted: string[][]): Group[] {
  return wanted.map((names) => {
    const found = groups.find(({ name }) => names.includes(name));
    if (!found) throw new Error(`No permission group named ${names[0]}`);
    return found;
  });
}

function gh(args: string[], input?: string): void {
  const result = spawnSync("gh", args, {
    input,
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  });
  if (result.status !== 0)
    throw new Error(`gh ${args.slice(0, 2).join(" ")} failed`);
}

async function main(): Promise<void> {
  const email = await ask("Cloudflare account email: ");
  const key = await askHidden(
    "Global API Key (dash.cloudflare.com/profile/api-tokens → Global API Key → View): ",
  );
  const credentials = { email, key };

  const [zone] = await cloudflare<
    { id: string; account: { id: string; name: string } }[]
  >(credentials, `/zones?name=${ZONE}`);
  if (!zone) throw new Error(`${ZONE} isn't on this Cloudflare login`);
  const account = zone.account;
  const confirm = await ask(
    `Deploy to account "${account.name}" (${account.id}), which has ${ZONE}? [y/N] `,
  );
  if (confirm.toLowerCase() !== "y")
    throw new Error("Stopped; nothing created");

  const groups = await cloudflare<Group[]>(
    credentials,
    "/user/tokens/permission_groups",
  );
  const token = await cloudflare<{ value: string }>(
    credentials,
    "/user/tokens",
    {
      name: "github-deploy-day-one-partner",
      policies: [
        {
          effect: "allow",
          resources: { [`com.cloudflare.api.account.${account.id}`]: "*" },
          permission_groups: pick(groups, ACCOUNT_GROUPS).map(({ id }) => ({
            id,
          })),
        },
        {
          effect: "allow",
          resources: { [`com.cloudflare.api.account.zone.${zone.id}`]: "*" },
          permission_groups: pick(groups, ZONE_GROUPS).map(({ id }) => ({
            id,
          })),
        },
      ],
    },
  );
  say("✓ Token created");

  gh(["variable", "set", "CLOUDFLARE_ACCOUNT_ID", "--body", account.id]);
  gh(["secret", "set", "CLOUDFLARE_API_TOKEN"], token.value);
  say("✓ Saved to GitHub: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN");
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
