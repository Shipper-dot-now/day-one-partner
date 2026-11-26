import { describe, expect, it } from "vitest";
import { dashboardRedirect, isSiteHost, siteRoute } from "./site-hosts";

const WEB_URL = "https://app.dayonepartner.com";
const page = (pathname: string, method = "GET") =>
  siteRoute({ method, pathname, isApi: false });
const api = (pathname: string, method = "GET") =>
  siteRoute({ method, pathname, isApi: true });

describe("isSiteHost", () => {
  it("is any host but the dashboard's", () => {
    expect(isSiteHost("partners.acme.com", WEB_URL)).toBe(true);
    expect(isSiteHost("app.dayonepartner.com", WEB_URL)).toBe(false);
    expect(isSiteHost("APP.dayonepartner.com", WEB_URL)).toBe(false);
  });

  it("is never true when the dashboard's address is unknown", () => {
    expect(isSiteHost("partners.acme.com", undefined)).toBe(false);
  });
});

describe("siteRoute", () => {
  it("serves the sign-up pages and their files", () => {
    for (const path of ["/apply", "/apply/acme", "/_next/static/a.js"]) {
      expect(page(path)).toEqual({ to: "page" });
    }
  });

  it("sends dashboard links for sign-up pages to the same page here", () => {
    expect(page("/join/acme")).toEqual({ to: "redirect", path: "/apply/acme" });
  });

  it("sends every other page to the company's programs", () => {
    for (const path of [
      "/",
      "/sign-in",
      "/portal",
      "/workspaces/w1",
      "/docs",
    ]) {
      expect(page(path)).toEqual({ to: "redirect", path: "/apply" });
    }
  });

  it("lets the pages read the company and a program, and nothing else", () => {
    expect(api("/v1/sites/partners.acme.com")).toEqual({ to: "api" });
    expect(api("/v1/programs/acme")).toEqual({ to: "api" });
    for (const [path, method] of [
      ["/api/auth/sign-in/email", "POST"],
      ["/api/auth/get-session", "GET"],
      ["/v1/programs/acme/applications", "POST"],
      ["/v1/programs/acme", "POST"],
      ["/v1/me/memberships", "GET"],
      ["/v1/workspaces/w1/programs", "GET"],
      ["/health", "GET"],
    ] as const) {
      expect(api(path, method)).toEqual({ to: "not_found" });
    }
  });
});

describe("dashboardRedirect", () => {
  it("sends /apply links on the dashboard's address to /join", () => {
    expect(dashboardRedirect("/apply/acme")).toBe("/join/acme");
    expect(dashboardRedirect("/apply")).toBe("/");
    expect(dashboardRedirect("/join/acme")).toBeNull();
    expect(dashboardRedirect("/applying")).toBeNull();
  });
});
