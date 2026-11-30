import { createLogger } from "@dop/logger";
import { describe, expect, it, vi } from "vitest";
import {
  KEY_SYNC_WAKE,
  keySyncRest,
  keySyncResting,
  type StateStore,
} from "./key-sync-gate.ts";

const logger = createLogger("worker", "silent");

function fakeState(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const puts: { key: string; value: string; ttl: number | undefined }[] = [];
  const state: StateStore = {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    put: (key, value, options) => {
      values.set(key, value);
      puts.push({ key, value, ttl: options?.expirationTtl });
      return Promise.resolve();
    },
  };
  return { state, puts };
}

const at = new Date("2026-11-02T10:00:00Z");
const later = (ms: number) => new Date(at.getTime() + ms);

describe("the note of when restricted keys are next due", () => {
  it("skips the database only while the note is in the future", async () => {
    const { state } = fakeState({
      [KEY_SYNC_WAKE]: String(later(5_000).getTime()),
    });
    expect(await keySyncResting(state, at)).toBe(true);
    expect(await keySyncResting(state, later(5_000))).toBe(false);
    expect(await keySyncResting(state, later(60_000))).toBe(false);
  });

  it("goes to the database when there is no note or it is garbled", async () => {
    expect(await keySyncResting(fakeState().state, at)).toBe(false);
    const garbled = fakeState({ [KEY_SYNC_WAKE]: "soon" });
    expect(await keySyncResting(garbled.state, at)).toBe(false);
  });

  it("goes to the database when KV fails to read", async () => {
    const broken: StateStore = {
      get: () => Promise.reject(new Error("kv down")),
      put: () => Promise.resolve(),
    };
    expect(await keySyncResting(broken, at)).toBe(false);
  });

  it("writes the time with a lifetime that never exceeds a quarter hour", async () => {
    const { state, puts } = fakeState();
    const rest = keySyncRest(state, logger, () => at);
    await rest(later(10_000));
    await rest(later(8 * 60_000));
    await rest(later(60 * 60_000));
    expect(puts.map((put) => put.ttl)).toEqual([60, 480, 900]);
    expect(puts[1]?.value).toBe(String(later(8 * 60_000).getTime()));
  });

  it("does not fail the job when KV fails to write", async () => {
    const warn = vi.fn();
    const broken: StateStore = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new Error("kv down")),
    };
    const rest = keySyncRest(broken, { ...logger, warn } as never, () => at);
    await expect(rest(later(60_000))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
