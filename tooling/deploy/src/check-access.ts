// Checks that a preview's dashboard answers only with the Cloudflare
// Access login: its data is a copy of staging's, so a public answer fails
// the deploy. Usage: node src/check-access.ts <url>
//
// A workers.dev hostname whose Worker hasn't propagated yet is answered by
// Cloudflare's edge with a 404 and no redirect, before Access runs. That
// isn't public (there's no app there yet), so it's retried.

const url = process.argv[2] ?? "";
// A new workers.dev hostname can take a couple of minutes to appear.
const ATTEMPTS = 25;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

if (!url.startsWith("https://")) fail("Usage: check-access.ts <https url>");

for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
  const response = await fetch(url, { redirect: "manual" }).catch(() => null);
  const location = response?.headers.get("location") ?? "";
  if (
    /^https:\/\/[^/]+\.cloudflareaccess\.com\/cdn-cgi\/access\/login/.test(
      location,
    )
  ) {
    process.stdout.write(`${url} is behind the Access login\n`);
    process.exit(0);
  }
  const propagating =
    response === null || (response.status === 404 && !location);
  if (!propagating && response.status < 500) {
    fail(
      `${url} answered ${response.status} without the Access login: it's public. Destroy the stage, then check the Access gate (pnpm deploy:access).`,
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 6_000));
}
fail(`${url} never answered with the Access login; re-run, or check by hand.`);
