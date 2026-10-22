import { type ParsedTokenInfo, TokenType } from "@streamparser/json";
import { MigrationConflict } from "./records.ts";

export function jsonTokenGuard() {
  let started = false;
  let depth = 0;
  let recordStart = 0;
  return (token: ParsedTokenInfo) => {
    if (!started && token.token !== TokenType.LEFT_BRACKET)
      throw new MigrationConflict("JSON exports must be an array of records.");
    started = true;
    if (depth === 1 && token.token === TokenType.LEFT_BRACE)
      recordStart = token.offset;
    assertTokenSize({ token, depth, recordStart });
    if (token.partial) return;
    if ([TokenType.LEFT_BRACE, TokenType.LEFT_BRACKET].includes(token.token))
      depth++;
    if ([TokenType.RIGHT_BRACE, TokenType.RIGHT_BRACKET].includes(token.token))
      depth--;
    if (depth > 20)
      throw new MigrationConflict(
        "JSON records may have at most 20 nested levels.",
      );
  };
}
function assertTokenSize(input: {
  token: ParsedTokenInfo;
  depth: number;
  recordStart: number;
}) {
  if (input.depth > 1 && input.token.offset - input.recordStart > 1_000_000)
    throw new MigrationConflict(
      "A JSON record is too large. Keep each record below 1 MB.",
    );
  if (
    typeof input.token.value === "string" &&
    input.token.value.length > 1_000_000
  )
    throw new MigrationConflict(
      "A JSON field is too large. Keep each field below 1 MB.",
    );
}
