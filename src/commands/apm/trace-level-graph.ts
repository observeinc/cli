import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { getApmTraceLevelGraph } from "../../rest/apm/get-apm-trace-level-graph";
import { ResponseError } from "../../rest/generated/runtime";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { formatTable, createColumnHelper } from "../../lib/formatters/table";
import {
  concretizeWindow,
  resolveWindow,
  timeWindowFlags,
} from "../../lib/time-window";
import type { OutputFormat } from "./apm-utils";
import {
  buildTraceLevelGraphRows,
  type TraceLevelGraphRow,
} from "./trace-level-graph-rows";

const DEFAULT_INTERVAL = "24h";

// Printed after the server's own 404 detail, which can name the dataset and
// window it searched. A bare "not found" also covers the API being disabled.
const NOT_FOUND_HINT =
  'If the trace should exist, pass --start/--end around the trace\'s time or widen --interval. A bare "not found" can also mean the trace-level graph API is not enabled for this account.';

interface GetApmTraceLevelGraphFlags {
  datasetId?: string;
  start?: string;
  end?: string;
  interval?: string;
  format?: OutputFormat;
  json?: boolean;
}

export interface GetApmTraceLevelGraphDeps {
  loadConfig?: typeof loadConfig;
  getApmTraceLevelGraph?: typeof getApmTraceLevelGraph;
}

const col = createColumnHelper<TraceLevelGraphRow>();

const COLUMNS = [
  col.accessor(
    (row) => (row.source == null ? "-" : `[${row.sourceKey}] ${row.source}`),
    { header: "SOURCE" },
  ),
  col.accessor((row) => `[${row.targetKey}] ${row.target}`, {
    header: "TARGET",
  }),
  col.accessor((row) => row.targetType ?? "-", { header: "TARGET TYPE" }),
  col.accessor((row) => (row.requests == null ? "-" : String(row.requests)), {
    header: "REQUESTS",
  }),
  col.accessor((row) => row.errors, { header: "ERRORS" }),
  col.accessor((row) => row.durationMs, {
    header: "DURATION(MS)",
    format: (value) => value.toFixed(3),
  }),
];

export async function traceLevelGraph(
  this: LocalContext,
  flags: GetApmTraceLevelGraphFlags,
  traceId: string,
  deps: GetApmTraceLevelGraphDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getApmTraceLevelGraph: getApmTraceLevelGraphImpl = getApmTraceLevelGraph,
  } = deps;
  const { process, writer: _writer } = this;

  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(_writer, { muted: format === "json" });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching trace-level graph...");

    const { startTime, endTime } = concretizeWindow(
      resolveWindow(flags),
      DEFAULT_INTERVAL,
    );

    const response = await getApmTraceLevelGraphImpl({
      config,
      traceId,
      startTime,
      endTime,
      datasetId: flags.datasetId,
    });

    const rows = buildTraceLevelGraphRows(response);

    // --json emits the rows with node/edge counts. It carries no span ids, so
    // the payload stays small even for traces with 100k spans.
    if (format === "json") {
      writer.write(
        JSON.stringify(
          {
            truncated: response.truncated,
            warning: response.warning,
            nodes: response.services.length,
            edges: response.invocations.length,
            rows,
          },
          null,
          2,
        ),
      );
      return;
    }

    writer.write(
      chalk.green(
        `${response.services.length} node(s), ${response.invocations.length} edge(s)`,
      ) + "\n",
    );
    if (response.warning) {
      writer.warn(response.warning.message);
    }

    if (rows.length === 0) {
      writer.warn("No services found in this trace.");
      return;
    }

    // Never shrink columns to the terminal width. A clipped cell can hide the
    // node key that tells two same-label nodes apart, so a narrow terminal
    // wraps the row instead.
    writer.write(
      formatTable(rows, COLUMNS, { maxWidth: Number.POSITIVE_INFINITY }),
    );
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    if (error instanceof ResponseError && error.response.status === 404) {
      writer.error(NOT_FOUND_HINT);
    }
    process.exitCode = 1;
  }
}

export const traceLevelGraphCommand = defineCommand({
  experimental: true,
  loader: async () => traceLevelGraph,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "traceId",
          brief: "Trace ID (32 hex characters)",
          parse: String,
        },
      ],
    },
    flags: {
      ...timeWindowFlags,
      datasetId: {
        kind: "parsed",
        parse: String,
        brief:
          "Dataset to read the trace from (defaults to the tracing dataset)",
        optional: true,
      },
      format: {
        kind: "enum",
        values: ["json"],
        brief: "Output format (json)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output as JSON (shorthand for --format=json)",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Get the service graph for one trace",
    fullDescription: [
      "Return the service-to-service graph for a single trace, one row per call",
      "between services, plus one row for each root service with no caller.",
      "Rows are sorted by duration, descending.",
      "",
      "Columns:",
      "  REQUESTS      invocations on the edge from SOURCE to TARGET (- on a root row)",
      "  ERRORS        error spans in the TARGET service, internal spans included",
      "  DURATION(MS)  execution time spent in the TARGET service itself (self time)",
      "",
      "A REQUESTS count far above the caller's own count is the N+1 signal.",
      "Several root rows mean orphaned spans. There are no per-span durations,",
      "and --json carries no span ids.",
      "",
      "The trace's time range is not known up front. The window defaults to the",
      "last 24h; use --start (ISO 8601) near the trace's time, or --interval",
      "(e.g. 7d), when the trace is older.",
    ].join("\n"),
  },
});
