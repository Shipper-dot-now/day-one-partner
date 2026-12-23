import { describe, expect, it } from "vitest";
import { healthy, minutesAgo, result } from "./setup-check.facts.ts";

describe("tracking script hosts", () => {
  it("lists a website once when programs share it", () => {
    const facts = healthy({
      websites: [
        "https://www.acme.example/",
        "https://acme.example/pricing",
        "https://acme.example/",
      ],
      sightings: [
        { host: "acme.example", lastSeenAt: minutesAgo(9) },
        { host: "www.acme.example", lastSeenAt: minutesAgo(2) },
      ],
    });
    expect(result(facts, "program")?.detail).toBe(
      "Referral links point to https://www.acme.example/.",
    );
    expect(result(facts, "tracking_script")).toMatchObject({
      status: "pass",
      detail: "Seen on acme.example 2 minutes ago.",
    });
  });

  it("lists a missing website once", () => {
    const facts = healthy({
      websites: ["https://acme.example/", "https://www.acme.example/"],
      sightings: [{ host: "app.acme.example", lastSeenAt: minutesAgo(1) }],
    });
    const detail = result(facts, "tracking_script")?.detail ?? "";
    expect(detail).toContain("but not on acme.example, where");
  });

  it("ignores Google Translate and Vercel preview hosts", () => {
    const facts = healthy({
      sightings: [
        { host: "acme-example.translate.goog", lastSeenAt: minutesAgo(1) },
        { host: "acme-git-main-team.vercel.app", lastSeenAt: minutesAgo(1) },
        { host: "app.acme.example", lastSeenAt: minutesAgo(1) },
      ],
    });
    const check = result(facts, "tracking_script");
    expect(check?.status).toBe("fail");
    expect(check?.detail).toBe(
      "It's running on app.acme.example, but not on acme.example, where referral links land.",
    );
  });

  it("counts only borrowed hosts as no script at all", () => {
    const facts = healthy({
      sightings: [
        { host: "acme-example.translate.goog", lastSeenAt: minutesAgo(1) },
      ],
    });
    expect(result(facts, "tracking_script")).toMatchObject({
      status: "fail",
      title: "Tracking script not found",
    });
  });

  it("keeps a Vercel host when it is the program's own website", () => {
    const facts = healthy({
      websites: ["https://acme.vercel.app/"],
      sightings: [{ host: "acme.vercel.app", lastSeenAt: minutesAgo(3) }],
    });
    expect(result(facts, "tracking_script")).toMatchObject({
      status: "pass",
      detail: "Seen on acme.vercel.app 3 minutes ago.",
    });
  });
});
