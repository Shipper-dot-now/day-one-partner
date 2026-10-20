import { describe, expect, it } from "vitest";
import { type Email, emailSchema } from "./message.ts";
import { renderEmail } from "./render.ts";

const base = {
  to: "ada@example.test",
  expiresAt: "2026-10-18T14:30:00.000Z",
};
const templates: Email["template"][] = [
  {
    kind: "verification",
    name: "Ada",
    actionUrl: "https://app.example.test/verify?token=sample&next=account",
  },
  {
    kind: "password-reset",
    name: "Ada",
    actionUrl: "https://app.example.test/reset/sample",
  },
  {
    kind: "invitation",
    workspaceName: "Acme",
    inviterName: "Ada",
    actionUrl: "https://app.example.test/invitations/sample",
  },
];

it.each(templates)(
  "renders branded $kind email with link and expiry",
  (template) => {
    const email = renderEmail({ ...base, template });
    expect(email.to).toBe(base.to);
    expect(email.html).toContain("Day One Partner");
    expect(email.html).toContain("#faf9f5");
    expect(email.html).toContain("#1b674d");
    expect(email.html).toContain('role="presentation"');
    expect(email.html).toContain("18 Oct 2026, 14:30 UTC");
    expect(email.text).toContain(template.actionUrl);
    expect(email.text).toContain("18 Oct 2026, 14:30 UTC");
    expect(email.html).not.toMatch(/<script|<link|<img|url\(/);
  },
);

it("escapes untrusted names, workspace labels and attribute content", () => {
  const email = renderEmail({
    ...base,
    template: {
      kind: "invitation",
      workspaceName: '<img src=x onerror="alert(1)">\r\nBcc: victim',
      inviterName: "<script>Ada & Bob's</script>",
      actionUrl: 'https://app.example.test/invite?value="&token=sample',
    },
  });
  expect(email.html).toContain(
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
  );
  expect(email.html).toContain(
    "&lt;script&gt;Ada &amp; Bob&#39;s&lt;/script&gt;",
  );
  expect(email.html).toContain("value=&quot;&amp;token=sample");
  expect(email.html).not.toMatch(/<script>|<img /);
  expect(email.subject).not.toMatch(/[\r\n]/);
});

describe("template boundary", () => {
  it.each([
    "not a URL",
    "javascript:alert(1)",
    "https://user:secret@example.test/invite",
  ])("rejects unsafe URL %s without throwing from safeParse", (actionUrl) => {
    const input = {
      ...base,
      template: { kind: "verification", name: "Ada", actionUrl },
    };
    expect(() => emailSchema.safeParse(input)).not.toThrow();
    expect(emailSchema.safeParse(input).success).toBe(false);
  });
});

it("renders approval without suggesting its portal link expires", () => {
  const email = renderEmail({
    ...base,
    template: {
      kind: "affiliate-approved",
      name: "<Ada & Bob>",
      programName: "Acme\r\nPartners <script>",
      actionUrl: "https://app.example.test/portal",
    },
  });
  expect(email.subject).not.toMatch(/[\r\n]/);
  expect(email.html).toContain("&lt;Ada &amp; Bob&gt;");
  expect(email.html).toContain("Partners &lt;script&gt;");
  expect(email.html).not.toContain("This link expires");
  expect(email.text).not.toContain("This link expires");
  expect(email.text).toContain("https://app.example.test/portal");
});
