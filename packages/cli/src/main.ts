import { flagValue, parseArgv } from "./args.ts";
import { readConfig, resolveConnection } from "./config.ts";
import { credentialFor } from "./credential.ts";
import { CliError, USAGE } from "./errors.ts";
import { defaultIo, type Io } from "./io.ts";
import { runLogin, runLogout } from "./login.ts";
import { createClient } from "./mcp-client.ts";
import { type Command, runCall, runSetup, runTools, runWhoami } from "./run.ts";
import { VERSION } from "./version.ts";

export const HELP = `dop ${VERSION}: Day 1 Partner from the terminal

Usage
  dop login                         Sign in with your browser (new accounts too)
  dop login dop_api_...             Sign in with an API key instead (CI, servers)
  dop logout                        Forget the saved sign-in
  dop whoami                        The workspace you reach and its setup status
  dop setup                         The setup guide for your agent, and what's left
  dop tools                         List every tool
  dop tools <tool>                  A tool's description and arguments
  dop <tool> [--arg value ...]      Run a tool (also: dop call <tool> ...)

Arguments
  --programId <id> --limit 20     Named after the tool's arguments, camelCase or
                                    kebab-case. Arrays take commas or a repeated flag.
  --input '{"programId":"abc"}'      All arguments as JSON; --input - reads stdin.
  --json                            Print the structured result as JSON.

Login options
  --url <instance>                  A self-hosted Day 1 Partner (default app.dayonepartner.com)
  --key -                           Read the API key from stdin
  --no-browser                      Print the sign-in link without opening it

Environment
  DOP_API_KEY    API key; beats a saved sign-in. Owners and admins make keys on
                 the dashboard's AI agents page.
  DOP_URL        Your instance, for self-hosting.
  DOP_TIMEOUT    Seconds to wait for an answer (default 300).

Exit codes: 0 done, 1 the request or tool failed, 2 usage or sign-in.

Examples
  dop list_programs
  dop list_affiliates --programId <program-id> --status pending
  dop get_stats --programId <program-id> --json | jq '.clicks'
`;

// Commands that take one more word after them.
const TWO_WORD_COMMANDS = new Set(["login", "tools", "call"]);

function wantsHelp(command: string | undefined, positionals: string[]) {
  if (!command || command === "help") return true;
  if (command === "login" || command === "logout") return true;
  return (command === "tools" || command === "call") && !positionals[1];
}

function connect(io: Io) {
  const connection = resolveConnection(io.env, readConfig(io.env));
  return createClient({
    url: connection.url,
    timeoutMs: connection.timeoutMs,
    credential: credentialFor({ connection, env: io.env, fetchImpl: io.fetch }),
    fetchImpl: io.fetch,
  });
}

/** Runs one command. Throws CliError for anything the person should see. */
export async function main(argv: string[], io: Io = defaultIo()) {
  const { positionals, flags } = parseArgv(argv);
  const [command] = positionals;
  if (command === "version" || flagValue(flags, "version") !== undefined) {
    io.stdout.write(`${VERSION}\n`);
    return;
  }
  const help = flagValue(flags, "help") !== undefined;
  if (
    !command ||
    command === "help" ||
    (help && wantsHelp(command, positionals))
  ) {
    io.stdout.write(HELP);
    return;
  }
  const maxWords = TWO_WORD_COMMANDS.has(command) ? 2 : 1;
  if (positionals.length > maxWords) {
    throw new CliError("Unexpected argument. Quote values with spaces.", USAGE);
  }
  if (command === "login") return runLogin(positionals, flags, io);
  if (command === "logout") return runLogout(io);

  const run: Command = {
    client: connect(io),
    flags,
    wantJson: flagValue(flags, "json") !== undefined,
    io,
  };
  if (command === "tools") return runTools(positionals[1], run);
  if (command === "whoami") return runWhoami(run);
  if (command === "setup") return runSetup(run);
  if (command === "call") {
    const [, tool] = positionals;
    if (!tool)
      throw new CliError("Usage: dop call <tool> [--arg value ...]", USAGE);
    return runCall(tool, run);
  }
  return await runCall(command, run);
}
