import type { Schemas } from "@dop/api-client";
import {
  lastActivity,
  percentDone,
  readingLine,
  SLOW_AFTER_SECONDS,
} from "@/lib/import-progress";

type Progress = NonNullable<Schemas["MigrationConnectorStatus"]["progress"]>;

/** How far a running import has got, and whether it is still moving. */
export function ImportProgress({ progress }: { progress: Progress }) {
  const { overall } = progress;
  const percent = overall ? percentDone(overall) : null;
  return (
    <div className="space-y-2">
      {percent !== null && (
        <>
          <p className="text-sm font-medium tabular-nums">{percent}% done</p>
          <div
            role="progressbar"
            aria-label="Import progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
        </>
      )}
      {progress.reading && (
        <p className="text-sm font-medium" aria-live="off">
          {readingLine(progress.reading)}
        </p>
      )}
      {progress.idleSeconds >= SLOW_AFTER_SECONDS ? (
        <p className="text-sm">
          Taking longer than usual. It keeps retrying on its own, so there is
          nothing you need to do.
        </p>
      ) : (
        // Changes on every refresh: not worth announcing each time.
        <p aria-live="off" className="text-sm text-muted-foreground">
          Last activity {lastActivity(progress.idleSeconds)}.
        </p>
      )}
    </div>
  );
}
