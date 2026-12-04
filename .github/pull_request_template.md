## What this changes

<!-- One or two sentences. Link the issue if there is one: Closes #123 -->

## How I tested it

<!-- Commands you ran, pages you clicked through, MCP tools you called. -->

## Checklist

- [ ] I have signed the [Contributor License Agreement](https://github.com/Shipper-dot-now/day-one-partner/blob/main/CLA.md) (the CLA bot asks on your first pull request)
- [ ] `pnpm ci:check` passes
- [ ] `pnpm test` passes, and new tests mock Stripe, Paddle, Polar, PayPal and every other external API
- [ ] Schema changes come with a migration from `pnpm db:generate`, route changes with `pnpm api:generate`
- [ ] New MCP tools have a description and a safety annotation
- [ ] UI changes include a screenshot
