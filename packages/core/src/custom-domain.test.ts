import { describe, expect, it } from "vitest";
import { parseCustomHostname } from "./custom-domain.ts";

const reserved = ["dayonepartner.com"];
const parse = (input: string) => parseCustomHostname(input, reserved);

describe("parseCustomHostname", () => {
  it("accepts a subdomain, tidying what people paste", () => {
    expect(parse("partners.acme.com")).toEqual({
      ok: true,
      hostname: "partners.acme.com",
    });
    expect(parse("  https://Partners.Acme.com/join?x=1 ")).toEqual({
      ok: true,
      hostname: "partners.acme.com",
    });
    expect(parse("partners.acme.co.uk.")).toEqual({
      ok: true,
      hostname: "partners.acme.co.uk",
    });
  });

  it("refuses a bare domain, which can't hold a CNAME", () => {
    expect(parse("acme.com")).toEqual({ ok: false, reason: "not_subdomain" });
    expect(parse("partners")).toEqual({ ok: false, reason: "not_subdomain" });
  });

  it("refuses what isn't a hostname", () => {
    for (const input of [
      "",
      "partners.acme.com:8080",
      "-partners.acme.com",
      "partners..acme.com",
      "partners.acme.c0m",
      "pärtners.acme.com",
      "user@partners.acme.com",
      "192.168.0.1",
      `${"a".repeat(64)}.acme.com`,
    ]) {
      expect(parse(input)).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("refuses our own hostnames and anything under them", () => {
    expect(parse("app.dayonepartner.com")).toEqual({
      ok: false,
      reason: "reserved",
    });
    expect(parseCustomHostname("a.b.acme.com", ["b.acme.com"])).toEqual({
      ok: false,
      reason: "reserved",
    });
  });
});
