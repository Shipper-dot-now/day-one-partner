import { describe, expect, it } from "vitest";
import {
  agentLinks,
  developerMessage,
  trackingPrompt,
} from "./agent-prompt.ts";

const snippet =
  '<script src="https://app.example/t.js" data-key="ws_123" defer></script>';

describe("trackingPrompt", () => {
  it("includes the company's own script and the Stripe step", () => {
    const prompt = trackingPrompt({ snippet });
    expect(prompt).toContain(snippet);
    expect(prompt).toContain("client_reference_id: referral");
    expect(prompt).toContain("Webflow, Framer, WordPress");
  });

  it("keeps an existing order reference when guiding Stripe setup", () => {
    const prompt = trackingPrompt({ snippet });
    expect(prompt).toContain("Keep any existing client_reference_id");
    expect(prompt).toContain("dop_referral");
  });

  it("gives the checkout step for the connected provider", () => {
    const paddle = trackingPrompt({ snippet, provider: "paddle" });
    expect(paddle).toContain("Make sure Paddle knows");
    expect(paddle).toContain("customData");
    expect(paddle).not.toContain("client_reference_id");
    const polar = trackingPrompt({ snippet, provider: "polar" });
    expect(polar).toContain("Make sure Polar knows");
    expect(polar).toContain("metadata: { dop_referral: referral }");
    expect(polar).not.toContain("client_reference_id");
  });

  it.each(["stripe", "paddle", "polar"] as const)(
    "stays short enough to travel in a link (%s)",
    (provider) => {
      const longest = Math.max(
        ...agentLinks(trackingPrompt({ snippet, provider })).map(
          (link) => link.href.length,
        ),
      );
      expect(longest).toBeLessThan(4_000);
    },
  );

  it("forwards the same instructions to a developer", () => {
    expect(developerMessage({ snippet })).toContain(
      trackingPrompt({ snippet }),
    );
  });
});

describe("agentLinks", () => {
  it("opens each tool with the prompt typed in", () => {
    const links = agentLinks("Add tracking & go");
    expect(links.map((link) => link.id)).toEqual([
      "chatgpt",
      "claude",
      "cursor",
      "grok",
    ]);
    for (const link of links) {
      expect(link.href).toContain("Add%20tracking%20%26%20go");
    }
  });
});
