import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("a new owner creates a workspace and sees what to set up", async ({
  page,
}) => {
  await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });

  await expect(
    page.getByRole("heading", { name: "Get your program ready" }),
  ).toBeVisible();
  await expect(page.getByText("Acme Analytics").first()).toBeVisible();
});
