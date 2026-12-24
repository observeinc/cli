import type { LocalContext } from "../../../context";
import { formatApiError } from "../../../lib/format-error";
import { intervalToMs } from "../../../lib/time-window";
import type { Writer } from "../../../lib/writer";
import {
  ReferenceTablesLoadOperation,
  ReferenceTablesLoadStatus,
} from "../../../rest/generated";
import { MAX_WAIT_SECONDS } from "../../../rest/reference-table/get-reference-table-load";
import {
  isFinal,
  type ReferenceTableLoad,
} from "../../../rest/reference-table/load";

const { Create, Replace, Append, Upsert } = ReferenceTablesLoadOperation;

const DEFAULT_TIMEOUT = "30m";

export interface FollowFlags {
  wait?: boolean;
  timeout?: string;
  json?: boolean;
}

/** `--wait`, `--timeout` and `--json`, shared by `load start` and `load view`. */
export const followFlags = {
  wait: {
    kind: "boolean",
    brief: "Wait until the load succeeds or fails; exit 1 if it fails",
    optional: true,
  },
  timeout: {
    kind: "parsed",
    parse: String,
    brief: `How long --wait waits, e.g. 10m or 2h (default ${DEFAULT_TIMEOUT}); exit 1 if the load is not done by then`,
    optional: true,
  },
  json: {
    kind: "boolean",
    brief: "Output the load as JSON",
    optional: true,
  },
} as const;

export interface Wait {
  timeout: string;
  timeoutMs: number;
}

/** How long to wait for the load, or undefined without `--wait`. */
export function parseWait(flags: FollowFlags): Wait | undefined {
  if (!flags.wait) {
    if (flags.timeout !== undefined) {
      throw new Error("--timeout goes with --wait");
    }
    return undefined;
  }
  const timeout = flags.timeout ?? DEFAULT_TIMEOUT;
  try {
    return { timeout, timeoutMs: intervalToMs(timeout) };
  } catch {
    throw new Error(
      `--timeout must be a duration like 10m or 2h (got "${timeout}")`,
    );
  }
}

type GetLoad = (args: {
  loadId: string;
  waitSeconds: number;
}) => Promise<ReferenceTableLoad>;

/**
 * With `wait`, follows the load until it is final or the timeout passes. Then
 * prints it, as JSON with `json`, and sets exit code 1 when it failed or the
 * wait stopped before it was final.
 */
export async function finishLoad({
  load,
  wait,
  getLoad,
  now = Date.now,
  json,
  writer,
  process,
}: {
  load: ReferenceTableLoad;
  wait: Wait | undefined;
  getLoad: GetLoad;
  now?: () => number;
  json: boolean;
  writer: Writer;
  process: LocalContext["process"];
}) {
  // Why --wait stopped before the load was final.
  let stoppedWaiting: string | undefined;
  if (wait && !isFinal(load)) {
    const waiting = `Waiting for load ${load.id} (${load.status})...`;
    // With --json, stdout holds only the final load. Name the load on stderr
    // at once, so a caller that is killed while it waits can still follow it.
    if (json) process.stderr.write(`${waiting}\n`);
    else writer.info(waiting);
    try {
      const followed = await followLoad({
        load,
        timeoutMs: wait.timeoutMs,
        getLoad,
        now,
      });
      load = followed.load;
      if (followed.timedOut) {
        stoppedWaiting = `it is still ${load.status} after ${wait.timeout}`;
      }
    } catch (error) {
      stoppedWaiting = `reading it failed: ${await formatApiError(error)}`;
    }
  }

  if (json) writer.write(JSON.stringify(load, null, 2));
  for (const warning of load.warnings) {
    writer.warn(`${warning.type}: ${warning.message}`);
  }

  const follow = `observe reference-table load view ${load.id} --wait`;
  switch (load.status) {
    case ReferenceTablesLoadStatus.Pending:
    case ReferenceTablesLoadStatus.Running:
      if (!json) {
        writer.write(
          `Load ${load.id} is ${load.status}: ${load.operation}${PREPOSITION[load.operation]} ${tableLabel(load)}.`,
        );
      }
      if (stoppedWaiting !== undefined) {
        writer.error(
          `Stopped waiting for load ${load.id}: ${stoppedWaiting}. The load goes on running; follow it with: ${follow}`,
        );
        process.exitCode = 1;
      } else {
        writer.info(`Follow it with: ${follow}`);
      }
      return;
    case ReferenceTablesLoadStatus.Succeeded:
      writer.success(succeededSummary(load));
      return;
    case ReferenceTablesLoadStatus.Failed:
      writer.error(
        `Load ${load.id} failed (${load.error.type}): ${load.error.message}`,
      );
      if (MAY_HAVE_WRITTEN.has(load.error.type)) {
        writer.error(RETRY_HINT[load.operation](load));
      }
      process.exitCode = 1;
      return;
  }
}

/** Lets the server hold each request until the load is final, up to its limit. */
async function followLoad({
  load,
  timeoutMs,
  getLoad,
  now,
}: {
  load: ReferenceTableLoad;
  timeoutMs: number;
  getLoad: GetLoad;
  now: () => number;
}) {
  const deadline = now() + timeoutMs;
  let current = load;
  while (!isFinal(current)) {
    const remainingMs = deadline - now();
    if (remainingMs <= 0) return { load: current, timedOut: true };
    current = await getLoad({
      loadId: current.id,
      waitSeconds: Math.min(MAX_WAIT_SECONDS, Math.ceil(remainingMs / 1000)),
    });
  }
  return { load: current, timedOut: false };
}

const PREPOSITION: Record<ReferenceTablesLoadOperation, string> = {
  [Create]: "",
  [Replace]: "",
  [Append]: " to",
  [Upsert]: " into",
};

function tableLabel(load: ReferenceTableLoad) {
  const parts: string[] = [];
  if (load.name !== null) parts.push(`"${load.name}"`);
  if (load.referenceTable) parts.push(`(${load.referenceTable.id})`);
  return parts.length > 0 ? parts.join(" ") : "the table";
}

function rows(count: number | null) {
  return count === 1 ? "1 row" : `${count ?? "?"} rows`;
}

function succeededSummary(load: ReferenceTableLoad) {
  const table = tableLabel(load);
  const written = rows(load.upsertCount);
  switch (load.operation) {
    case Create:
      return `Created reference table ${table} with ${written}.`;
    case Replace:
      return load.deleteCount === null
        ? `Replaced the rows of ${table} with ${written}.`
        : `Replaced the rows of ${table}: ${written} written, ${rows(load.deleteCount)} removed.`;
    case Append:
      return `Appended ${written} to ${table}.`;
    case Upsert:
      return `Upserted ${written} into ${table}.`;
  }
}

// The failures after which the write may still have committed.
const MAY_HAVE_WRITTEN = new Set([
  "interrupted",
  "write_outcome_unknown",
  "internal_error",
]);

const RETRY_HINT: Record<
  ReferenceTablesLoadOperation,
  (load: ReferenceTableLoad) => string
> = {
  [Create]: (load) =>
    `The table, or its dataset "Reference Tables/${load.name ?? ""}", may exist now. Check before you retry.`,
  [Replace]: () =>
    "The rows may have been written. A Replace is safe to retry.",
  [Append]: () =>
    "The rows may have been written. Check the table's rows before you retry, or the retry can add them twice.",
  [Upsert]: () => "The rows may have been written. An Upsert is safe to retry.",
};
