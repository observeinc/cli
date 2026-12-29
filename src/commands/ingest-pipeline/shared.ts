import chalk from "chalk";
import type { LocalContext } from "../../context";
import {
  type PipelineListError,
  type PipelineSpecVersionRef,
  ResponseError,
  type UserRef,
} from "../../rest/generated";
import { errorType, formatApiError } from "../../lib/format-error";
import { renderAsCSV } from "../../lib/formatters/csv";
import { isPlainObject } from "../../lib/parsers";
import { muteStatusWriter, type Writer } from "../../lib/writer";

export interface OutputFlags {
  format?: "json" | "csv";
  json?: boolean;
}

export const outputFlags = {
  format: {
    kind: "enum",
    values: ["json", "csv"],
    brief: "Output format (json, csv)",
    optional: true,
  },
  json: {
    kind: "boolean",
    brief: "Output as JSON (shorthand for --format=json)",
    optional: true,
  },
} as const;

export function resolveOutput({
  writer: contextWriter,
  flags,
}: {
  writer: Writer;
  flags: OutputFlags;
}) {
  const format = flags.json ? "json" : flags.format;
  const isStructured = format !== undefined;
  const writer = muteStatusWriter(contextWriter, { muted: isStructured });
  return {
    writer,
    isStructured,
    tryPrintStructured: (payload: object) => {
      if (format === "json") writer.write(JSON.stringify(payload, null, 2));
      if (format === "csv") writer.write(renderAsCSV(payload));
      return isStructured;
    },
  };
}

// Returns the digits as a string: IDs are int64, which a JavaScript number cannot
// always hold exactly.
export function parsePipelineId(value: string): string {
  if (!/^[1-9][0-9]*$/.test(value)) {
    throw new Error(
      `Invalid ID: "${value}". An ID is a positive whole number, such as 41100005.`,
    );
  }
  return value;
}

export function formatUser(user: UserRef): string {
  return user.label ?? user.id;
}

export function formatVersion(version: PipelineSpecVersionRef | null): string {
  return version?.record?.version ?? version?.id ?? "-";
}

export async function formatPipelineError(error: unknown): Promise<string> {
  return formatProblem({
    message: await formatApiError(error),
    details: await readErrorDetails(error),
  });
}

export function formatProblem({
  message,
  details,
}: {
  message: string;
  details?: readonly unknown[] | null;
}): string {
  return [
    message,
    ...(details ?? []).map((detail) => `  ${formatDetail(detail)}`),
  ].join("\n");
}

async function readErrorDetails(error: unknown): Promise<unknown[]> {
  if (!(error instanceof ResponseError)) return [];
  try {
    const body: unknown = await error.response.clone().json();
    const details = isPlainObject(body) ? body.details : undefined;
    return Array.isArray(details) ? (details as unknown[]) : [];
  } catch {
    return [];
  }
}

function formatDetail(detail: unknown): string {
  if (!isPlainObject(detail) || typeof detail.message !== "string") {
    return JSON.stringify(detail);
  }
  const { stage, field, pointer, message } = detail;
  const location = [
    typeof stage === "number" && `stage ${stage}`,
    typeof field === "string" && field && `field ${field}`,
    typeof pointer === "string" && pointer,
  ].filter(Boolean);
  return location.length > 0 ? `${location.join(", ")}: ${message}` : message;
}

const HINT_BY_ERROR_TYPE = new Map([
  [
    "spec_in_use",
    "A binding still uses a version of this spec. Find it with `observe ingest-pipeline binding list`, delete it, then retry.",
  ],
  [
    "version_in_use",
    "A binding still uses this version. Find it with `observe ingest-pipeline binding list`, delete it or move it to another version, then retry.",
  ],
  [
    "not_pipeline_dataset",
    "Use the ID of a pipeline dataset. Create one with `observe source-dataset create --kind Pipeline --label <label>`.",
  ],
  [
    "no_catch_all_dataset",
    "A source dataset of the same input schema type must exist for the data that the binding does not take. Create one with `observe source-dataset create --schema-type <type> --label <label>`, then retry.",
  ],
  [
    "binding_busy",
    "An earlier change to this binding is not finished. Check it with `observe ingest-pipeline binding view <bindingId>`, then retry.",
  ],
]);

export async function failWithPipelineError({
  context: { process, writer },
  error,
  notFoundResource,
}: {
  context: LocalContext;
  error: unknown;
  notFoundResource?: { kind: string; id: string };
}): Promise<void> {
  process.exitCode = 1;
  if (
    notFoundResource &&
    error instanceof ResponseError &&
    error.response.status === 404
  ) {
    writer.error(`${notFoundResource.kind} not found: ${notFoundResource.id}`);
    return;
  }
  writer.error(`Error: ${await formatPipelineError(error)}`);
  const hint = HINT_BY_ERROR_TYPE.get((await errorType(error)) ?? "");
  if (hint) writer.error(hint);
}

export function warnListErrors({
  context: { process },
  kind,
  errors,
}: {
  context: LocalContext;
  kind: string;
  errors: PipelineListError[];
}): void {
  for (const { id, type, message } of errors) {
    process.stderr.write(
      `${chalk.yellow("⚠")} Could not return ${kind} ${id}: ${message} (${type})\n`,
    );
  }
}
