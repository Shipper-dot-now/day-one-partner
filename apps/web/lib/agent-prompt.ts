import { PROVIDER_LABELS, type SaleProvider } from "./payment-providers.ts";

const READ_REFERRAL =
  "read the referral in the browser with window.DayOnePartner.ready((referral) => { ... })";

/** How the referral reaches each provider's checkout. */
const CHECKOUT_STEPS: Record<SaleProvider, string[]> = {
  stripe: [
    "- Stripe Payment Links, Pricing Tables and Buy Buttons need nothing more; the script handles them.",
    `- If my code creates Stripe Checkout Sessions, ${READ_REFERRAL}, send it to my server with the checkout request, and merge dop_referral into the session metadata when a referral exists. Keep any existing client_reference_id. If unused, also set client_reference_id: referral.`,
  ],
  paddle: [
    "- Paddle buttons (paddle_button) need nothing more; the script handles them.",
    `- If my code opens the checkout with Paddle.Checkout.open, ${READ_REFERRAL} and, when there is one, add dop_referral: referral to the checkout's customData, keeping any custom data already there.`,
  ],
  polar: [
    "- Polar checkout links need nothing more; the script handles them.",
    `- If my server creates Polar checkouts, ${READ_REFERRAL}, send it to my server with the checkout request, and set metadata: { dop_referral: referral } on the checkout.`,
  ],
};

type PromptInput = { snippet: string; provider?: SaleProvider };

/**
 * Instructions a company hands to its AI tool or developer to install
 * tracking. Built only from our own template and public values (the
 * script's address and the workspace's public key), never secrets, because
 * they travel in links and chat histories. The checkout step is for the
 * provider the workspace connected, Stripe when it hasn't yet.
 */
export function trackingPrompt(input: PromptInput): string {
  const provider = input.provider ?? "stripe";
  return [
    "Add Day One Partner affiliate tracking to my website.",
    "",
    "1. Add this script to the <head> of every page of my marketing site and my app:",
    input.snippet,
    "",
    `2. Make sure ${PROVIDER_LABELS[provider]} knows who referred each customer:`,
    ...CHECKOUT_STEPS[provider],
    "",
    "3. If my app has sign-up, call window.DayOnePartner.signup(email) in the browser right after an account is created, with the new account's email. It credits later payments from that email, even from another device.",
    "",
    "If my site is built with Webflow, Framer, WordPress, Shopify or a similar builder, walk me through where to paste the script instead of writing code.",
    "Change nothing else. When you're done, list what you changed.",
  ].join("\n");
}

/** The same instructions as a message to forward to a developer. */
export function developerMessage(input: PromptInput): string {
  return [
    "Hi! Could you add our affiliate tracking (Day One Partner)? It takes a few minutes:",
    "",
    trackingPrompt(input),
  ].join("\n");
}

export type AgentLink = { id: string; label: string; href: string };

/**
 * Tools that open with the instructions already typed in. Cursor documents
 * its prompt links; ChatGPT, Claude and Grok's `?q=` links work but aren't
 * documented, so the page always offers "Copy prompt" next to them.
 */
export function agentLinks(prompt: string): AgentLink[] {
  const text = encodeURIComponent(prompt);
  return [
    { id: "chatgpt", label: "ChatGPT", href: `https://chatgpt.com/?q=${text}` },
    { id: "claude", label: "Claude", href: `https://claude.ai/new?q=${text}` },
    {
      id: "cursor",
      label: "Cursor",
      href: `https://cursor.com/link/prompt?text=${text}`,
    },
    { id: "grok", label: "Grok", href: `https://grok.com/?q=${text}` },
  ];
}
