// Neon's API, for deploy:preview-setup: just enough to make sure previews
// have a `staging` branch to fork.

const API = "https://console.neon.tech/api/v2";

type Branch = { id: string; name: string; default?: boolean };

async function neon<T>(key: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(
      `Neon refused ${path} (${response.status}): ${detail.slice(0, 200)}`,
    );
  }
  return (await response.json()) as T;
}

/**
 * The project's `staging` branch, created if it's missing: schema-only from
 * the default branch, so previews never copy production's data, only its
 * tables. Each preview's migrations then bring it up to date.
 */
export async function ensureStagingBranch(
  key: string,
  projectId: string,
): Promise<"existed" | "created"> {
  const { branches } = await neon<{ branches: Branch[] }>(
    key,
    `/projects/${projectId}/branches`,
  );
  if (branches.some(({ name }) => name === "staging")) return "existed";
  const main = branches.find((branch) => branch.default) ?? branches[0];
  if (!main) throw new Error("The Neon project has no branches");
  await neon(key, `/projects/${projectId}/branches`, {
    branch: { name: "staging", parent_id: main.id, init_source: "schema-only" },
  });
  return "created";
}
