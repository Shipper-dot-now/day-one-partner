import { cn } from "cn";

/**
 * Every agent the marketing site lists, with the same logo files (served from
 * /public/agents). "mark" logos are a glyph drawn on a white tile; "tile" logos
 * already are the app icon.
 */
const agents = [
  ["Claude Code", "claudecode.png", "tile"],
  ["Claude", "claude.svg", "mark"],
  ["Codex", "codex.png", "tile"],
  ["ChatGPT", "chatgpt.png", "tile"],
  ["Cursor", "cursor.svg", "tile"],
  ["Antigravity CLI (Google)", "antigravity.png", "mark"],
  ["OpenCode", "opencode.png", "tile"],
  ["OpenClaw", "openclaw.svg", "mark"],
  ["Hermes Agent", "hermes.png", "tile"],
  ["Cline", "cline.svg", "mark"],
  ["Kilo Code", "kilo.svg", "tile"],
  ["GitHub Copilot", "copilot.svg", "mark"],
  ["Windsurf", "windsurf.svg", "tile"],
  ["Amp", "amp.svg", "tile"],
  ["Factory", "factory.svg", "tile"],
  ["Zed", "zed.png", "tile"],
  ["Warp", "warp.png", "tile"],
  ["n8n", "n8n.svg", "mark"],
] as const;

export function AgentLogos() {
  return (
    <ul
      className="grid grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-1.5"
      aria-label="Works with these agents"
    >
      {agents.map(([name, file, kind]) => (
        <li
          key={name}
          title={name}
          className="flex min-w-0 items-center gap-2 rounded-lg bg-card py-1 pr-2 pl-1 text-xs font-medium ring-1 ring-border"
        >
          <span className="flex size-6.5 shrink-0 items-center justify-center overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-black/10">
            {/* biome-ignore lint/performance/noImgElement: tiny static logos */}
            <img
              src={`/agents/${file}`}
              alt=""
              width={26}
              height={26}
              loading="lazy"
              className={cn(
                kind === "mark" ? "size-[62%] object-contain" : "size-full",
              )}
            />
          </span>
          <span className="truncate">{name}</span>
        </li>
      ))}
    </ul>
  );
}
