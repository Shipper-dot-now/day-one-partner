import { BotIcon } from "lucide-react";
import { siClaude, siCursor } from "simple-icons";

const brands: Record<string, { title: string; path: string }> = {
  claude: siClaude,
  cursor: siCursor,
};

/**
 * A tool's logo where an openly licensed one exists (Simple Icons, CC0);
 * ChatGPT and Grok have none there, so they get a neutral assistant icon.
 */
export function AgentIcon({ id }: { id: string }) {
  const brand = brands[id];
  if (!brand) return <BotIcon aria-hidden />;
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      aria-hidden
      className="size-4"
      fill="currentColor"
    >
      <path d={brand.path} />
    </svg>
  );
}
