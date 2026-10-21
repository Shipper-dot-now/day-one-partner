import { ProgramJson } from "../programs/json.ts";
import { createWorkspace, signUp, type TestApp } from "./harness.ts";
import { asUser, newProgram, parsed } from "./programs.ts";

export async function commissionCompany(t: TestApp) {
  const cookie = await signUp(t.app, `${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ approval: "auto" })),
    ),
    ProgramJson,
  );
  const affiliate = await signUp(
    t.app,
    `${crypto.randomUUID()}@x.test`,
    "Ada Lovelace",
  );
  await t.app.request(
    `/v1/programs/${program.slug}/applications`,
    asUser(affiliate, "POST", {}),
  );
  return {
    cookie,
    workspaceId,
    program,
    affiliate,
    base: `/v1/workspaces/${workspaceId}`,
  };
}
