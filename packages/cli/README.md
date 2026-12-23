# Day 1 Partner CLI

Run Day 1 Partner from the terminal: set up tracking, move an affiliate
program over from Rewardful, FirstPromoter, Tolt or Dub, and run it day to
day. Built for AI agents (Claude Code, Codex, Cursor), scripts and CI.

```sh
npx @dayonepartner/cli login        # sign in with your browser; new accounts too
npx @dayonepartner/cli setup        # the setup guide, and what's left to do
npx @dayonepartner/cli list_programs
```

Install it to get the `dop` command:

```sh
npm i -g @dayonepartner/cli
dop tools
```

## Let your agent do it

Tell your coding agent:

> Set up Day 1 Partner for this app. Run `npx @dayonepartner/cli login`,
> then `npx @dayonepartner/cli setup` and follow it.

`login` opens your browser once. Sign in, or create your account and
workspace right there, and approve. The agent does the rest with the tools
below; anything that moves money stays with a person in the dashboard.

## Signing in

- **`dop login`**: opens the browser and signs you in with OAuth. The CLI
  keeps an hour-long access token and a 30-day refresh token, and renews
  the access token on its own. Disconnect it any time on the dashboard's
  **AI agents** page. `--no-browser` prints the link instead of opening it.
- **`dop login dop_api_…`** (or `--key -` to read it from stdin): signs in
  with an API key. Owners and admins make keys on the **AI agents** page.
- **`DOP_API_KEY`**: an API key from the environment, for CI and cron. It
  beats a saved sign-in, so a job never uses someone's laptop login.
- **`DOP_URL`** or `dop login --url <instance>`: a self-hosted Day 1
  Partner. Defaults to `https://app.dayonepartner.com`.
- **`DOP_TIMEOUT`**: seconds to wait for an answer (default 300).

The sign-in is saved to `~/.config/day-one-partner/config.json` with mode
600. `dop logout` removes it.

## Commands

| Command | What it does |
| --- | --- |
| `dop login` / `dop logout` | Sign in or out |
| `dop whoami` | The workspace you reach and its setup status |
| `dop setup` | The setup guide for agents, then this workspace's status |
| `dop tools` | Every tool |
| `dop tools <tool>` | A tool's description and arguments |
| `dop <tool> --arg value …` | Run a tool (also `dop call <tool> …`) |

The tools come from the server, so new ones appear without a CLI update.
They act as you, with your role in the workspace: a member can read
everything but change nothing.

## Arguments

- Flags use the tool's argument names, camelCase or kebab-case:
  `--programId` or `--program-id`.
- Numbers and booleans are typed from the tool's schema: `--limit 20`.
- Arrays take commas or a repeated flag: `--codes "SAVE10,SAVE20"`.
- `--input '<json>'` passes every argument as JSON; `--input -` reads it
  from stdin. Flags override fields from `--input`.
- `--json` prints the structured result as JSON.
- A misspelled argument is refused before anything runs.

## Exit codes

`0` done · `1` the request or tool failed (reasons on stdout) · `2` usage
or sign-in.

## Examples

```sh
# Who's waiting for approval
dop list_affiliates --programId <program-id> --status pending

# Pipe JSON in and out
echo '{"programId":"<program-id>"}' | dop get_stats --input - --json | jq '.clicks'

# CI: commissions held for review, as CSV
DOP_API_KEY=dop_api_… npx -y @dayonepartner/cli export_commissions --programId <program-id> > held.csv
```
