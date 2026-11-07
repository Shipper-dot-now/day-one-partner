import { describe, expect, it } from "vitest";
import { pickWorkspace } from "./last-workspace";

const first = { id: "first" };
const second = { id: "second" };

describe("pickWorkspace", () => {
  it("opens the workspace last opened", () => {
    expect(pickWorkspace([first, second], "second")).toBe(second);
  });

  it("opens the first when none is remembered or it's no longer theirs", () => {
    expect(pickWorkspace([first, second], null)).toBe(first);
    expect(pickWorkspace([first, second], "left")).toBe(first);
  });

  it("has nothing to open without a workspace", () => {
    expect(pickWorkspace([], "second")).toBeUndefined();
  });
});
