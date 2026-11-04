import { describe, expect, it } from "vitest";
import { chooseProgram } from "./choose-program";

const starter = { id: "starter", affiliates: 0 };
const gold = { id: "gold", affiliates: 992 };
const silver = { id: "silver", affiliates: 992 };

describe("chooseProgram", () => {
  it("shows the program asked for", () => {
    expect(chooseProgram([starter, gold], "starter")).toBe(starter);
  });

  it("otherwise shows the one with the most affiliates, oldest first on a tie", () => {
    expect(chooseProgram([starter, gold, silver], null)).toBe(gold);
    expect(chooseProgram([starter, gold], "deleted")).toBe(gold);
  });

  it("shows the only program, or none", () => {
    expect(chooseProgram([starter], null)).toBe(starter);
    expect(chooseProgram([], null)).toBeUndefined();
  });
});
