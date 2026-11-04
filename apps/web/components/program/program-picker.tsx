"use client";

import type { Schemas } from "@dop/api-client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { chooseProgram } from "@/lib/choose-program";
import { usePrograms } from "./queries";

type Program = Schemas["ProgramSummary"];

/**
 * The workspace's programs and the one the program pages show, chosen in
 * the page's address (?program=) so it survives a reload or a shared link.
 */
export function useSelectedProgram(workspaceId: string) {
  const query = usePrograms(workspaceId);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const program = query.data
    ? chooseProgram(query.data, params.get("program"))
    : undefined;
  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("program", id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  return { ...query, program, select };
}

/** Chooses between programs; nothing to choose with just one. */
export function ProgramPicker({
  programs,
  program,
  select,
}: {
  programs: readonly Program[];
  program: Program | undefined;
  select: (id: string) => void;
}) {
  if (programs.length < 2 || !program) return null;
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Program</span>
      <select
        className="h-9 min-w-0 max-w-full rounded-md border bg-background px-3 text-sm"
        value={program.id}
        onChange={(event) => select(event.target.value)}
      >
        {programs.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name} ·{" "}
            {option.affiliates === 1
              ? "1 affiliate"
              : `${option.affiliates.toLocaleString()} affiliates`}
          </option>
        ))}
      </select>
    </label>
  );
}
