import chalk from "chalk";
import type { LocalContext } from "../../context";
import { loadConfig } from "../../lib/config";
import { defineCommand } from "../../lib/stricli-wrappers";
import { resolveWindow, timeWindowFlags } from "../../lib/time-window";
import {
  PipelineColumnType,
  type PipelineOutputKey,
  type PipelinePreviewMeta,
  type PipelinePreviewOutput,
  type PipelinePreviewResponse,
  type PipelinePreviewRow,
} from "../../rest/generated";
import {
  type PreviewPipelineBody,
  previewPipeline,
} from "../../rest/ingest-pipeline/preview-pipeline";
import {
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  formatProblem,
  resolveOutput,
} from "./shared";
import { readStagesFile } from "./stages-file";

const MAX_SAMPLE_SIZE = 500;
const MAX_VALUE_LENGTH = 200;

interface PreviewPipelineFlags extends OutputFlags {
  file?: string;
  versionId?: string;
  sourceDatasetId?: string;
  bindingId?: string;
  field?: string;
  value?: readonly string[];
  start?: string;
  end?: string;
  sampleSize?: number;
}

export interface PreviewPipelineDeps {
  loadConfig?: typeof loadConfig;
  previewPipeline?: typeof previewPipeline;
  readFile?: (path: string) => string;
}

export async function preview(
  this: LocalContext,
  flags: PreviewPipelineFlags,
  deps: PreviewPipelineDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    previewPipeline: previewImpl = previewPipeline,
    readFile,
  } = deps;
  const { process } = this;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });
  const isCsv = flags.format === "csv" && !flags.json;

  try {
    const body = buildPreviewBody({ flags, readFile });
    const { startTime, endTime } = resolveWindow({
      start: flags.start,
      end: flags.end,
    });
    const config = loadConfigImpl();

    writer.info("Previewing pipeline...");

    const result = await previewImpl({ config, body, startTime, endTime });

    if (result.errors.length > 0) process.exitCode = 1;
    for (const problem of result.errors) {
      writer.error(`Error: ${formatProblem(problem)}`);
    }
    if (result.meta.truncated) {
      process.stderr.write(
        `${chalk.yellow("⚠")} The preview reached a size limit. Rows may be missing and long values may be cut.\n`,
      );
    }

    if (tryPrintStructured(isCsv ? result.rows : result)) return;
    if (result.errors.length === 0) {
      writer.write(
        result.rows.length > 0
          ? formatRows(result)
          : explainNoRows({ meta: result.meta, bindingId: flags.bindingId }),
      );
    }
  } catch (error) {
    await failWithPipelineError({ context: this, error });
  }
}

function buildPreviewBody({
  flags,
  readFile,
}: {
  flags: PreviewPipelineFlags;
  readFile?: (path: string) => string;
}): PreviewPipelineBody {
  const { file, versionId, sourceDatasetId, bindingId, field, value } = flags;
  requireExactlyOne({ "--file": file, "--version-id": versionId });
  requireExactlyOne({
    "--source-dataset-id": sourceDatasetId,
    "--binding-id": bindingId,
  });
  const values = value ?? [];
  if ((field === undefined) !== (values.length === 0)) {
    throw new Error("Use --field and --value together.");
  }
  return {
    stages:
      file === undefined ? undefined : readStagesFile({ path: file, readFile }),
    specVersion: versionId === undefined ? undefined : { id: versionId },
    sourceDataset:
      sourceDatasetId === undefined ? undefined : { id: sourceDatasetId },
    binding: bindingId === undefined ? undefined : { id: bindingId },
    predicate: field === undefined ? undefined : { field, values: [...values] },
    sampleSize: flags.sampleSize,
  };
}

function requireExactlyOne(flags: Record<string, string | undefined>): void {
  const names = Object.keys(flags);
  const given = names.filter((name) => flags[name] !== undefined);
  if (given.length === 0) throw new Error(`Set ${names.join(" or ")}.`);
  if (given.length > 1) {
    throw new Error(`Set only one of ${names.join(" and ")}.`);
  }
}

function explainNoRows({
  meta: { sampledFrom },
  bindingId,
}: {
  meta: PipelinePreviewMeta;
  bindingId?: string;
}): string {
  if (sampledFrom > 0) {
    return `No rows from about ${sampledFrom} log(s) in the time window: the filters left none of the sampled logs.`;
  }
  const noLogs =
    "No rows: found no logs to sample in the time window. Try another window with --start and --end.";
  return bindingId === undefined
    ? noLogs
    : `${noLogs}\nA new binding has no logs until it is active, and it keeps a sample for a limited time only.`;
}

function formatRows({
  rows,
  outputSchema,
  meta,
}: PipelinePreviewResponse): string {
  const failedCount = rows.filter((row) => row.errors.length > 0).length;
  const failed = failedCount > 0 ? `, ${failedCount} with errors` : "";
  return [
    chalk.green(
      `${rows.length} row(s) from about ${meta.sampledFrom} log(s) in the time window${failed}:`,
    ),
    ...rows.map((row, index) => formatRow({ row, index, outputSchema })),
  ].join("\n\n");
}

function formatRow({
  row: { output, errors },
  index,
  outputSchema,
}: {
  row: PipelinePreviewRow;
  index: number;
  outputSchema: PipelineOutputKey[];
}): string {
  const cells = output
    ? outputSchema.map((outputKey) => {
        const value = readOutput({ output, outputKey });
        return {
          label: formatOutputKey(outputKey),
          value:
            outputKey.type === PipelineColumnType.Float64
              ? formatFloat(value)
              : formatValue(value),
        };
      })
    : [];
  const labelWidth = Math.max(...cells.map(({ label }) => label.length));
  return [
    chalk.bold(`Row ${index + 1}${output ? "" : " (no output)"}`),
    ...cells.map(
      ({ label, value }) =>
        `  ${chalk.dim(label.padEnd(labelWidth))}  ${value}`,
    ),
    ...errors.map(
      ({ type, field, message }) =>
        `  ${chalk.yellow("⚠")} ${field}: ${message} (${type})`,
    ),
  ].join("\n");
}

function formatOutputKey({ column, key }: PipelineOutputKey): string {
  return key === null ? column : `${column}.${key}`;
}

function readOutput({
  output,
  outputKey: { column, key },
}: {
  output: PipelinePreviewOutput;
  outputKey: PipelineOutputKey;
}): unknown {
  // The generated type has camelCase columns, but the API sends the column names
  // of the output schema, such as observed_timestamp.
  const columns = output as unknown as Record<string, unknown>;
  const value = columns[column];
  return key === null ? value : (value as Record<string, unknown>)[key];
}

// The API writes 1.5 as 1.500000000000000e+00.
function formatFloat(value: unknown): string {
  return String(JSON.parse(JSON.stringify(value ?? null)));
}

// Quotes a string that holds control characters, so that a log cannot break the
// layout or send escape codes to the terminal.
function formatValue(value: unknown): string {
  const text =
    typeof value === "string" && !/\p{Cc}/u.test(value)
      ? value
      : JSON.stringify(value ?? null).replace(
          // JSON.stringify leaves these control characters as they are.
          /[\u007f-\u009f]/g,
          (char) => `\\u00${char.charCodeAt(0).toString(16)}`,
        );
  return text.length > MAX_VALUE_LENGTH
    ? `${text.slice(0, MAX_VALUE_LENGTH - 1)}…`
    : text;
}

function parseSampleSize(value: string): number {
  const size = Number(value);
  if (!Number.isInteger(size) || size < 1 || size > MAX_SAMPLE_SIZE) {
    throw new Error(`Sample size must be between 1 and ${MAX_SAMPLE_SIZE}`);
  }
  return size;
}

export const previewCommand = defineCommand({
  experimental: true,
  loader: async () => preview,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      file: {
        kind: "parsed",
        parse: String,
        brief:
          'Path to a JSON file with an array of stages, or an object with a "stages" array (or use --version-id)',
        optional: true,
      },
      versionId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief: "ID of a published version to preview (or use --file)",
        optional: true,
      },
      sourceDatasetId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief: "ID of the source dataset to sample (or use --binding-id)",
        optional: true,
      },
      bindingId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief:
          "ID of the binding whose logs to sample (or use --source-dataset-id)",
        optional: true,
      },
      field: {
        kind: "parsed",
        parse: String,
        brief:
          "Sample only logs where this field of the stages has one of the --value values",
        optional: true,
      },
      value: {
        kind: "parsed",
        parse: String,
        brief: "Value of --field after processing (repeat for multiple)",
        optional: true,
        variadic: true,
      },
      start: {
        ...timeWindowFlags.start,
        brief: "Window start (ISO 8601; default: 30 minutes before the end)",
      },
      end: {
        ...timeWindowFlags.end,
        brief: "Window end (ISO 8601; default: now)",
      },
      sampleSize: {
        kind: "parsed",
        parse: parseSampleSize,
        brief: `Number of logs to sample (1-${MAX_SAMPLE_SIZE}, default 50)`,
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: {
    brief: "Preview pipeline stages on a sample of real logs",
    fullDescription: [
      "Run stages on a sample of real logs and show the resulting rows. Nothing is",
      "saved.",
      "",
      "Choose what to run with --file or --version-id, and the logs to run it on",
      "with --source-dataset-id or --binding-id.",
      "",
      "The exit code is 1 when the stages cannot run, and every problem is listed.",
      "A field that fails on a single row is shown with that row and does not change",
      "the exit code.",
      "",
      `Text output cuts values at ${MAX_VALUE_LENGTH} characters. JSON output holds the whole`,
      "response, with the original logs. CSV output holds the rows.",
      "",
      "Examples:",
      "  observe ingest-pipeline preview --file stages.json --source-dataset-id 41000001",
      "  observe ingest-pipeline preview --version-id 41200007 --binding-id 41300001 --sample-size 10",
      "  observe ingest-pipeline preview --file stages.json --source-dataset-id 41000001 --field service --value api --value web",
    ].join("\n"),
  },
});
