import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ask, askHidden, gh, say } from "./prompt.ts";

// `pnpm deploy:ci-token`: creates the Cloudflare API token GitHub deploys
// with, scoped to what the stack needs (docs/deploying.md), and saves it
// and the account id to the repository, with this machine's login to
// Alchemy's state store. Cloudflare only lets a Global API Key create
// tokens, so it's asked for here, hidden, and never stored.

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

/** Where Alchemy keeps this machine's login to its Cloudflare state store. */
const STATE_STORE_LOGIN = join(
  homedir(),
  ".alchemy/credentials/default/cloudflare-state-store.json",
);

/**
 * Saves the state-store login for CI, which can't fetch it with a scoped
 * token, when it's for this account. A local deploy writes it.
 */
function saveStateStoreLogin(accountId: string): void {
  if (!existsSync(STATE_STORE_LOGIN)) {
    say(
      "! No state-store login here yet: deploy once locally, then run this again",
    );
    return;
  }
  const login = readFileSync(STATE_STORE_LOGIN, "utf8");
  const { accountId: loginAccount } = JSON.parse(login) as {
    accountId?: string;
  };
  if (loginAccount !== accountId) {
    say(
      "! This machine's state-store login is for another account: deploy once locally to this one, then run this again",
    );
    return;
  }
  gh(["secret", "set", "ALCHEMY_STATE_STORE"], login);
  say("✓ Saved to GitHub: ALCHEMY_STATE_STORE");
}

async function main(): Promise<void> {
  const email = await ask("Cloudflare account email: ");
  const key = await askHidden(
    "Global API Key (dash.cloudflare.com/profile/api-tokens → Global API Key → View): ",
  );
  const credentials = { email, key };
  // The zone production's APP_DOMAIN is on, such as example.com.
  const zoneName =
    process.env.CLOUDFLARE_ZONE?.trim() ||
    (await ask("Cloudflare zone of the app's domain (e.g. example.com): "));

  const [zone] = await cloudflare<
    { id: string; account: { id: string; name: string } }[]
  >(credentials, `/zones?name=${encodeURIComponent(zoneName)}`);
  if (!zone) throw new Error(`${zoneName} isn't on this Cloudflare login`);
  const account = zone.account;
  const confirm = await ask(
    `Deploy to account "${account.name}" (${account.id}), which has ${zoneName}? [y/N] `,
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
  saveStateStoreLogin(account.id);
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
