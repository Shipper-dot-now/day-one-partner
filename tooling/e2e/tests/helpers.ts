import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";

export const PASSWORD = "correct-horse-battery";

/** A unique address per call, so tests never collide on the same database. */
export function uniqueEmail(label: string): string {
  return `${label}-${randomUUID()}@example.test`;
}

export async function signUp(
  page: Page,
  { name, email, next }: { name: string; email: string; next?: string },
) {
  await page.goto(
    next ? `/sign-up?next=${encodeURIComponent(next)}` : "/sign-up",
  );
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}

/** Signs up a new owner and creates their workspace; returns its id. */
export async function signUpWithWorkspace(
  page: Page,
  { email, company }: { email: string; company: string },
): Promise<string> {
  await signUp(page, { name: "Olu Owner", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("Company name").fill(company);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/workspaces\/[^/]+$/);
  const workspaceId = new URL(page.url()).pathname.split("/").at(-1);
  if (!workspaceId) throw new Error(`No workspace id in ${page.url()}`);
  return workspaceId;
}
