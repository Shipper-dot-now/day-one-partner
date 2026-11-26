/** Why an address can't be a company's own domain for its sign-up pages. */
export type HostnameProblem = "invalid" | "not_subdomain" | "reserved";

export type ParsedHostname =
  | { ok: true; hostname: string }
  | { ok: false; reason: HostnameProblem };

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^[a-z]{2,63}$/;

/** What people paste: a hostname, perhaps with a scheme, path or final dot. */
function bareHost(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
}

/**
 * The hostname a company wants its sign-up pages on, such as
 * `partners.acme.com`, from what they typed. It must be a subdomain: a
 * bare domain (`acme.com`) can't point at us with a CNAME. `reserved` are
 * our own hostnames; neither they nor anything under them is accepted.
 */
export function parseCustomHostname(
  input: string,
  reserved: readonly string[],
): ParsedHostname {
  const hostname = bareHost(input);
  const labels = hostname.split(".");
  const valid =
    hostname.length <= 253 &&
    labels.every((label) => LABEL.test(label)) &&
    TOP_LEVEL.test(labels.at(-1) ?? "");
  if (!valid) return { ok: false, reason: "invalid" };
  if (labels.length < 3) return { ok: false, reason: "not_subdomain" };
  const ours = reserved.some(
    (own) => hostname === own || hostname.endsWith(`.${own}`),
  );
  return ours ? { ok: false, reason: "reserved" } : { ok: true, hostname };
}
