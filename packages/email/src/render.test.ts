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
    expect(email.html).toContain("#fbfbf9");
    expect(email.html).toContain("#0a2a66");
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

it("tells an affiliate their program moved, with a one-line subject and no expiry", () => {
  const email = renderEmail({
    ...base,
    template: {
      kind: "program-moved",
      name: "Ada",
      companyName: "Acme\r\nInc <b>",
      actionUrl: "https://partners.acme.test/dashboard",
    },
  });
  expect(email.subject).toBe("Acme  Inc <b>'s affiliate program has moved");
  expect(email.html).toContain("Acme");
  expect(email.html).not.toContain("<b>");
  expect(email.text).toContain("Your referral links keep working");
  expect(email.text).toContain("https://partners.acme.test/dashboard");
  expect(email.text).not.toContain("This link expires");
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

describe("notifications", () => {
  const portal = "https://app.example.test/portal";
  const notifications: [Email["template"], string, string][] = [
    [
      {
        kind: "application-received",
        programName: "Acme Partners",
        applicantName: "Ada Lovelace",
        actionUrl: "https://app.example.test/workspaces/w1/affiliates",
      },
      "New application for Acme Partners",
      "Ada Lovelace wants to promote Acme Partners.",
    ],
    [
      {
        kind: "commission-earned",
        name: "Ada",
        programName: "Acme Partners",
        amount: "$9.80",
        sales: 1,
        actionUrl: portal,
      },
      "You earned $9.80 from Acme Partners",
      "Hi Ada, a customer you referred just paid, earning you $9.80",
    ],
    [
      {
        kind: "commission-earned",
        name: "Ada",
        programName: "Acme Partners",
        amount: "$29.40",
        sales: 3,
        actionUrl: portal,
      },
      "You earned $29.40 from Acme Partners",
      "Hi Ada, 3 customers you referred just paid",
    ],
    [
      {
        kind: "payout-sent",
        name: "Ada",
        companyName: "Acme Analytics",
        amount: "$120.00",
        method: "PayPal",
        actionUrl: portal,
      },
      "Acme Analytics sent you $120.00",
      "has sent $120.00 to your PayPal account",
    ],
    [
      {
        kind: "payout-sent",
        name: "Ada",
        companyName: "Acme Analytics",
        amount: "$120.00",
        method: "bank",
        actionUrl: portal,
      },
      "Acme Analytics sent you $120.00",
      "has sent $120.00 to your bank account",
    ],
    [
      {
        kind: "payouts-due",
        workspaceName: "Acme Analytics",
        promoters: 1,
        amount: "$120.00",
        actionUrl: "https://app.example.test/workspaces/w1/payouts",
      },
      "An affiliate is waiting to be paid",
      "One affiliate in Acme Analytics is owed $120.00",
    ],
    [
      {
        kind: "payouts-due",
        workspaceName: "Acme Analytics",
        promoters: 4,
        amount: "$120.00 and €40.00",
        actionUrl: "https://app.example.test/workspaces/w1/payouts",
      },
      "4 affiliates are waiting to be paid",
      "4 affiliates in Acme Analytics are owed $120.00 and €40.00",
    ],
  ];

  it.each(notifications)(
    "renders %o without an expiry line",
    (template, subject, introduction) => {
      const email = renderEmail({ ...base, template });
      expect(email.subject).toBe(subject);
      expect(email.text).toContain(introduction);
      expect(email.text).toContain(template.actionUrl);
      expect(email.text).not.toContain("This link expires");
      expect(email.html).not.toContain("This link expires");
    },
  );

  it("keeps names from breaking subjects or markup", () => {
    const email = renderEmail({
      ...base,
      template: {
        kind: "payout-sent",
        name: "Ada",
        companyName: "Acme\r\nBcc: x <b>",
        amount: "$1.00",
        method: "Wise",
        actionUrl: portal,
      },
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.html).toContain("Bcc: x &lt;b&gt;");
  });
});

describe("a verification code", () => {
  const email = {
    to: "ada@example.com",
    expiresAt: "2026-10-27T10:10:00.000Z",
    template: {
      kind: "verification-code" as const,
      name: "Ada",
      code: "042117",
      actionUrl:
        "https://app.example.com/verify-email?email=ada%40example.com#code=042117",
    },
  };

  it("shows the code to type, and a link that fills it in", () => {
    const rendered = renderEmail(email);
    expect(rendered.html).toContain(">042117</p>");
    expect(rendered.html).toContain("Confirm email");
    expect(rendered.html).toContain("#code=042117");
    expect(rendered.html).toContain("This code and link expire at");
    expect(rendered.text).toContain("Your code: 042117");
    expect(rendered.subject).not.toContain("042117");
  });

  it("refuses anything but six digits", () => {
    expect(() =>
      renderEmail({ ...email, template: { ...email.template, code: "<b>" } }),
    ).toThrow();
  });
});

describe("an email in a company's name", () => {
  const sender = {
    name: "Acme <Partners>",
    logoUrl: "https://app.example.test/v1/brands/ws_1/logo?v=1",
    color: "#ff6600",
    textColor: "#000000" as const,
  };
  const approved: Email["template"] = {
    kind: "affiliate-approved",
    name: "Ada",
    programName: "Acme Partners",
    actionUrl: "https://partners.acme.test/dashboard",
  };

  it("shows its logo and colour, says who it's from, and is sent in its name", () => {
    const email = renderEmail({ ...base, sender, template: approved });
    expect(email.html).toContain(
      '<img src="https://app.example.test/v1/brands/ws_1/logo?v=1" alt="Acme &lt;Partners&gt;"',
    );
    expect(email.html).toContain('bgcolor="#ff6600"');
    expect(email.html).toContain("color:#000000;text-decoration:none");
    expect(email.html).toContain(
      "Sent for Acme &lt;Partners&gt; by Day One Partner.",
    );
    expect(email.text).toContain(
      "Sent for Acme <Partners> by Day One Partner.",
    );
    expect(email.fromName).toBe("Acme <Partners>");
  });

  it("uses its name and our colour when it has no logo or colour", () => {
    const plain = { ...sender, logoUrl: null, color: null, textColor: null };
    const email = renderEmail({ ...base, sender: plain, template: approved });
    expect(email.html).not.toContain("<img");
    expect(email.html).toContain('bgcolor="#0a2a66"');
    expect(email.fromName).toBe("Acme <Partners>");
  });

  it("refuses a colour that isn't a plain hex code", () => {
    expect(() =>
      renderEmail({
        ...base,
        sender: { ...sender, color: 'red" onclick="x' },
        template: approved,
      }),
    ).toThrow();
  });
});
