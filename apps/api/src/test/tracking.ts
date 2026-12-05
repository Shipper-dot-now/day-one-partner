import { createWorkspace, signUp, type TestApp } from "./harness.ts";
import { asUser, newProgram } from "./programs.ts";

/** The dashboard's proxy vouches for the visitor's IP with this. */
export const PROXY_SECRET = "proxy-secret-for-tests";
export const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15";

/** A company whose program has one affiliate, "ada-lovelace". */
export async function companyWithAffiliate(
  t: TestApp,
  settings: Record<string, unknown> = {},
) {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await (
    await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ approval: "auto", ...settings })),
    )
  ).json();
  const affiliate = await signUp(
    t.app,
    `ada-${crypto.randomUUID()}@x.test`,
    "Ada Lovelace",
  );
  await t.app.request(
    `/v1/programs/${(program as { slug: string }).slug}/applications`,
    asUser(affiliate, "POST", {}),
  );
  return { workspaceId, owner: cookie };
}

/** Calls a tracking endpoint the way the script does, from a visitor's page. */
export function track(
  t: TestApp,
  path: string,
  body: Record<string, unknown>,
  {
    ip = "203.0.113.7",
    agent = BROWSER,
    origin = "https://acme.example" as string | null,
  } = {},
) {
  return t.app.request(path, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain",
      // A server calling us sends no Origin.
      ...(origin === null ? {} : { Origin: origin }),
      "User-Agent": agent,
      "X-Dop-Client-Ip": ip,
      "X-Dop-Proxy-Secret": PROXY_SECRET,
    },
    body: JSON.stringify(body),
  });
}
