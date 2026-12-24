import { describe, expect, it } from "vitest";
import { type Email, emailSchema } from "./message.ts";
import { renderEmail } from "./render.ts";

const announcement = (
  changes: Partial<Extract<Email["template"], { kind: "announcement" }>> = {},
): Email => ({
  to: "ada@example.test",
  expiresAt: "2026-12-30T10:00:00.000Z",
  sender: {
    name: "Acme",
    logoUrl: null,
    color: "#ff5500",
    textColor: "#000000",
  },
  template: {
    kind: "announcement",
    name: "Ada",
    companyName: "Acme",
    subject: "Double commissions this week",
    body: "From Monday, every sale pays double.\nTell your audience.\n\nThanks for everything,\nthe Acme team",
    actionUrl: "https://partners.acme.test/dashboard",
    stopUrl: "https://app.example.test/unsubscribe?token=abc",
    ...changes,
  },
});

describe("an announcement", () => {
  it("shows the company's words as paragraphs, in its name, with a way to stop them", () => {
    const email = renderEmail(announcement());
    expect(email.subject).toBe("Double commissions this week");
    expect(email.fromName).toBe("Acme");
    expect(email.html).toContain(">ACME</p>");
    expect(email.html).toContain(
      "From Monday, every sale pays double.<br>Tell your audience.</p>",
    );
    expect(email.html).toContain("Thanks for everything,<br>the Acme team</p>");
    expect(email.html).toContain(
      'href="https://app.example.test/unsubscribe?token=abc"',
    );
    expect(email.html).toContain("Stop emails like this from Acme");
    expect(email.html).toContain("#ff5500");
    expect(email.html).not.toContain("expires");
    expect(email.text).toContain(
      "Hi Ada,\n\nFrom Monday, every sale pays double.\nTell your audience.\n\nThanks for everything,\nthe Acme team",
    );
    expect(email.text).toContain(
      "Stop emails like this from Acme: https://app.example.test/unsubscribe?token=abc",
    );
    expect(email.text).toContain(
      "Open your dashboard: https://partners.acme.test/dashboard",
    );
  });

  it("escapes what the company typed and keeps the subject on one line", () => {
    const email = renderEmail(
      announcement({
        subject: "New\r\nterms <b>",
        body: '<script>alert(1)</script>\n\n<a href="x">click</a>',
      }),
    );
    expect(email.subject).toBe("New  terms <b>");
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain('<a href="x">');
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).toContain("New\r\nterms &lt;b&gt;");
  });

  it("drops empty paragraphs and Windows line endings", () => {
    const email = renderEmail(
      announcement({ body: "One\r\n\r\n\r\n   \r\n\r\nTwo" }),
    );
    expect(email.text).toContain("Hi Ada,\n\nOne\n\nTwo\n\n");
  });

  it("refuses an empty body, a long subject or a stop link that isn't web", () => {
    for (const changes of [
      { body: "" },
      { subject: "x".repeat(151) },
      { stopUrl: "javascript:alert(1)" },
    ])
      expect(emailSchema.safeParse(announcement(changes)).success).toBe(false);
  });

  it("leaves other emails' eyebrow alone", () => {
    const email = renderEmail({
      to: "ada@example.test",
      expiresAt: "2026-12-30T10:00:00.000Z",
      template: {
        kind: "verification",
        name: "Ada",
        actionUrl: "https://app.example.test/verify",
      },
    });
    expect(email.html).toContain(">YOUR ACCOUNT</p>");
    expect(email.html).not.toContain("Stop emails");
  });
});
