import { readFileSync } from "node:fs";

/**
 * The tracker script, read from disk where the API runs on Node. Workers
 * can't read the app's own files, so the Worker entry imports it as a text
 * module instead.
 */
export function readTrackerSource(): string {
  return readFileSync(new URL("./tracker.js", import.meta.url), "utf8");
}
