# Contributing to Day 1 Partner

Thanks for helping. Bug reports, fixes, new import sources, payment providers and docs improvements are all welcome.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

New here? Issues labelled [`good first issue`](https://github.com/Shipper-dot-now/day-one-partner/labels/good%20first%20issue) are small, well-scoped and a good way in.

## Getting set up

You need Node 24 (`nvm use`), pnpm 12 and Postgres 18. The steps are in the [README](README.md#local-development), and the architecture rules every change follows are in [AGENTS.md](AGENTS.md). The test suite runs without any Stripe, Paddle, Polar or PayPal account.

## Before you open a pull request

```bash
pnpm ci:check   # Biome lint and format check, then typecheck every package
pnpm test       # unit and integration tests (needs local Postgres)
```

- Keep pull requests focused on one change, and describe what it does and how you tested it.
- Tests must never call Stripe, Paddle, Polar, PayPal, the source platforms (Rewardful, FirstPromoter, Tolt, Dub) or any other external API. Mock the client.
- Money is an integer count of minor units held as a `bigint`, with a currency code. Never floats.
- Ledger entries are append-only. A correction is a new entry with its own idempotency key.
- Schema changes need a migration from `pnpm db:generate`. Route changes need `pnpm api:generate`, with the result committed. CI fails if either drifts.
- New MCP tools need a description and the right safety annotation (`readOnly`, `changes` or `destructive` from `apps/api/src/mcp/result.ts`).
- Biome enforces file, function and complexity limits. Split code by responsibility rather than raising a limit.
- UI changes: include a screenshot in the pull request.

## Reporting bugs and security issues

Open a [GitHub issue](https://github.com/Shipper-dot-now/day-one-partner/issues) for bugs and feature requests. For a security problem, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Contributor License Agreement

Before we can merge your first pull request, you sign the [Contributor License Agreement](CLA.md) (CLA). It takes one comment: the CLA bot posts the sentence to copy on your pull request, and the "cla" check turns green once you have signed. You sign once, and it covers all your future contributions.

The CLA is based on the Apache individual CLA, a common choice for open source projects that also run a hosted product. You keep the copyright in your work. You give the Day 1 Partner project owner the right to use and relicense your contribution, including in the hosted version of Day 1 Partner, which is how the hosted product and this repository can share code.

## License of contributions

Contributions are published in this repository under the [GNU AGPL v3.0](LICENSE), the license of this repository, as set out in the [CLA](CLA.md).
