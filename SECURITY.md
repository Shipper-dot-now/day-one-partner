# Security policy

Day One Partner tracks referrals, calculates commissions and pays people.
We take reports about it seriously and are grateful for them.

## Reporting a vulnerability

Email **security@dayonepartner.com**. Please don't open a public issue,
pull request or discussion for a security problem.

Include what you can:

- what an attacker could do, and what they need first (an account, a
  workspace role, an API key, nothing);
- the steps or a proof of concept;
- the affected version or commit, and whether it's the hosted service or a
  self-hosted install.

You can also use GitHub's private vulnerability reporting on this
repository, if it's turned on.

## What to expect

- We confirm we've received your report within 3 working days.
- We tell you whether we can reproduce it, and how severe we think it is,
  within 10 working days.
- We keep you updated while we fix it, and agree a disclosure date with
  you. We credit you in the advisory unless you'd rather we didn't.

## Scope

In scope: this repository's code (the API, worker, dashboard and packages)
and the hosted service at dayonepartner.com.

Out of scope:

- denial of service by volume, and missing rate limits without a concrete
  impact;
- reports from automated scanners without a working exploit;
- social engineering, and physical attacks;
- issues in third-party services (Stripe, PayPal, Paddle, Polar, Cloudflare)
  that aren't caused by how this code uses them;
- self-hosted installs that are misconfigured against the documentation.

## Testing the hosted service

Use your own accounts and workspaces, and Stripe test mode. Don't access,
change or delete other people's data, don't move real money, and stop and
report as soon as you've shown the problem. Testing in good faith within
these rules won't lead to any action from us.

## Supported versions

Fixes go into the `main` branch. Self-hosters should run a recent `main`.
