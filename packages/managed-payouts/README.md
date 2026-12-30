# @dop/managed-payouts

The extension point for managed payouts, Day One Partner's hosted service
that pays promoters for the company in their own country and collects their
tax forms. This package offers nothing: `createManagedPayouts` returns null,
so the dashboard shows managed payouts as unavailable.

The hosted version replaces this directory with the private implementation
at deploy time. It keeps the package name, the `createManagedPayouts` export
(a `ManagedPayoutsFactory` from `@dop/providers`) and this exact dependency
list, so `pnpm install --frozen-lockfile` still passes. See
docs/payouts.md, "Managed payouts".
