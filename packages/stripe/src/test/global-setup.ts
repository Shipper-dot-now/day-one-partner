import { prepareTestDatabase } from "@dop/db/testing";
import type { TestProject } from "vitest/node";

export async function setup(project: TestProject): Promise<void> {
  project.provide("databaseUrl", await prepareTestDatabase("stripe"));
}
