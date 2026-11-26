import { describe, expect, it } from "vitest";
import { fillPost } from "./promo-post.ts";

const LINK = "https://acme.com/?via=ada";

describe("fillPost", () => {
  it("puts the affiliate's link wherever {link} appears", () => {
    expect(fillPost("Try Acme: {link} (or {link})", LINK)).toBe(
      `Try Acme: ${LINK} (or ${LINK})`,
    );
  });

  it("copies the link as written, even with $ in it", () => {
    expect(fillPost("Go: {link}", "https://acme.com/?x=$&y=$'")).toBe(
      "Go: https://acme.com/?x=$&y=$'",
    );
  });

  it("adds the link at the end when the post has no {link}", () => {
    expect(fillPost("Acme saves me hours.  ", LINK)).toBe(
      `Acme saves me hours.\n\n${LINK}`,
    );
  });
});
