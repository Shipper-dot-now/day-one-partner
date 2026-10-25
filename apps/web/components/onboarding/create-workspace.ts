"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import {
  emptyProgram,
  programRequest,
} from "@/components/program/program-form-values";
import { api } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";
import {
  programSlugFrom,
  type SwitchSource,
  websiteFrom,
  withSuffix,
} from "@/lib/onboarding";

/** URL-safe workspace slug with a short random suffix, so names never collide. */
const workspaceSlugFor = (name: string) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)}-${crypto.randomUUID().slice(0, 6)}`;

export type NewWorkspaceValues = {
  name: string;
  website: string;
  switching: "none" | SwitchSource;
};

/**
 * The first program, with the same defaults as the program form (20% for
 * 12 months, 60-day cookie, 30-day hold), so the company starts with a
 * working program it can adjust later.
 */
async function createFirstProgram(input: {
  workspaceId: string;
  company: string;
  website: string;
}) {
  const create = (address: string) =>
    dataOrThrow(
      api.POST("/v1/workspaces/{workspaceId}/programs", {
        params: { path: { workspaceId: input.workspaceId } },
        body: programRequest({
          ...emptyProgram,
          name: `${input.company} Partners`.slice(0, 100),
          slug: address,
          websiteUrl: input.website,
        }),
      }),
    );
  const preferred = programSlugFrom(input.company);
  try {
    return await create(preferred);
  } catch (error) {
    // The address is public and first come, first served: try another.
    if (error instanceof ApiError && error.status === 409) {
      return create(withSuffix(preferred));
    }
    throw error;
  }
}

/**
 * Creates the workspace and, when a website was given, its first program.
 * A program that can't be created doesn't stop the company getting in: the
 * setup checklist asks for it again. Returns where to go next.
 */
export async function createWorkspace(values: NewWorkspaceValues): Promise<{
  workspaceId: string;
  programCreated: boolean | null;
  next: string;
}> {
  const company = values.name.trim();
  const workspace = await unwrap(
    authClient.organization.create({
      name: company,
      slug: workspaceSlugFor(company),
    }),
  );
  const website = websiteFrom(values.website);
  let programCreated: boolean | null = null;
  if (website) {
    programCreated = await createFirstProgram({
      workspaceId: workspace.id,
      company,
      website,
    }).then(
      () => true,
      () => false,
    );
  }
  const base = `/workspaces/${workspace.id}`;
  return {
    workspaceId: workspace.id,
    programCreated,
    next:
      values.switching === "none"
        ? base
        : `${base}/migrations?source=${values.switching}`,
  };
}
