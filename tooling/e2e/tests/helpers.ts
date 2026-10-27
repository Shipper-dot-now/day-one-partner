import { randomUUID } from "node:crypto";
import { createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { type APIRequestContext, expect, type Page } from "@playwright/test";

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
  await confirmEmail(page, email);
}

/** The latest verification code emailed to an address (from the queue). */
export async function emailedCode(email: string): Promise<string> {
  const database = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [row] = await database.db.$client<{ code: string }[]>`
      select data -> 'template' ->> 'code' as code from queue_jobs
      where name = 'email' and data ->> 'to' = ${email}
        and data -> 'template' ->> 'kind' = 'verification-code'
      order by start_after desc, id desc limit 1`;
    if (!row) throw new Error(`No verification code emailed to ${email}`);
    return row.code;
  } finally {
    await database.close();
  }
}

/** Enters the emailed code on the page sign-up or sign-in sent us to. */
export async function confirmEmail(page: Page, email: string) {
  await expect(page).toHaveURL(/\/verify-email\?/);
  await page.getByLabel("Verification code").fill(await emailedCode(email));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/verify-email/);
}

/** Confirms an email signed up through the API, signing that context in. */
export async function confirmEmailByApi(
  request: APIRequestContext,
  { email, origin }: { email: string; origin: string },
) {
  const verified = await request.post("/api/auth/email-otp/verify-email", {
    data: { email, otp: await emailedCode(email) },
    headers: { Origin: origin },
  });
  expect(verified.ok()).toBe(true);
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
