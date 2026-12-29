import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import chalk from "chalk";
import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { previewMonitor } from "../../rest/monitor/preview-monitor";
import {
  MonitorPreviewSourceMode,
  type AlertColumn,
  type CompositeMonitorPreviewAlert,
  type MonitorCreateRequest,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { isPlainObject, parseJsonFile } from "../../lib/parsers";
import { formatTable, createColumnHelper } from "../../lib/formatters/table";
import { renderAsCSV } from "../../lib/formatters/csv";

type OutputFormat = "json" | "csv";

interface PreviewMonitorFlags {
  file: string;
  start?: string;
  end?: string;
  activeAt?: string;
  source?: MonitorPreviewSourceMode;
  format?: OutputFormat;
  json?: boolean;
}

export interface PreviewMonitorDeps {
  loadConfig?: typeof loadConfig;
  previewMonitor?: typeof previewMonitor;
  readFile?: (path: string) => string;
}

function columnName(column: AlertColumn): string {
  return (
    column.columnPath?.name ??
    column.linkColumn?.name ??
    column.correlationTag?.tag ??
    "?"
  );
}

const col = createColumnHelper<CompositeMonitorPreviewAlert>();
const ALERT_COLUMNS = [
  col.accessor((row) => row.startTime, { header: "START" }),
  col.accessor((row) => row.endTime, { header: "END" }),
  col.accessor((row) => row.level, { header: "LEVEL" }),
  col.accessor((row) => (row.isActive ? "yes" : "no"), { header: "ACTIVE" }),
  col.accessor(
    (row) =>
      row.capturedValues
        .map((v) => `${columnName(v.column)}=${v.value ?? "null"}`)
        .join(", ") || "-",
    { header: "VALUES" },
  ),
];

export async function preview(
  this: LocalContext,
  flags: PreviewMonitorFlags,
  deps: PreviewMonitorDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    previewMonitor: previewImpl = previewMonitor,
    readFile: readFileImpl = (p) => readFileSync(p, "utf-8"),
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();

    const parsed = parseJsonFile<unknown>(
      readFileImpl(resolve(flags.file)),
      "--file",
    );
    if (!isPlainObject(parsed)) {
      writer.error("--file must contain a JSON object describing a monitor.");
      process.exitCode = 1;
      return;
    }
    if (flags.activeAt && (flags.start || flags.end)) {
      writer.error("--active-at cannot be combined with --start or --end.");
      process.exitCode = 1;
      return;
    }

    writer.info("Previewing monitor...");

    const result = await previewImpl({
      config,
      // The server requires a name but ignores it.
      monitorCreateRequest: {
        ...parsed,
        name:
          typeof parsed.name === "string" && parsed.name !== ""
            ? parsed.name
            : "preview",
      } as unknown as MonitorCreateRequest,
      startTime: flags.start,
      endTime: flags.end,
      activeAt: flags.activeAt,
      source: flags.source,
    });

    if (format === "json") {
      writer.write(JSON.stringify(result, null, 2));
      return;
    }
    if (format === "csv") {
      writer.write(renderAsCSV(result.alerts));
      // CSV has no field for a warning, so send it to stderr and keep stdout
      // parseable.
      for (const warning of result.warnings) {
        process.stderr.write(`${warning.code}: ${warning.message}\n`);
      }
      return;
    }

    writer.write(
      chalk.bold(
        `${result.alerts.length} alert(s) between ${result.evalWindow.startTime} and ${result.evalWindow.endTime}, sampled every ${result.evaluationIntervalSeconds}s`,
      ),
    );
    for (const warning of result.warnings) {
      writer.warn(`${warning.code}: ${warning.message}`);
    }
    if (result.alerts.length === 0) {
      writer.write(
        chalk.dim(
          "No alerts. An empty result does not tell a healthy monitor from an input query that returned no rows: check the input dataset and filter.",
        ),
      );
      return;
    }
    writer.write(formatTable(result.alerts, ALERT_COLUMNS));
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

const VALID_SOURCES = Object.values(MonitorPreviewSourceMode);

export function parseSource(value: string): MonitorPreviewSourceMode {
  if (!VALID_SOURCES.includes(value as MonitorPreviewSourceMode)) {
    throw new Error(
      `Invalid source: "${value}". Available sources: ${VALID_SOURCES.join(", ")}`,
    );
  }
  return value as MonitorPreviewSourceMode;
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
        brief: "Path to a JSON file with the monitor to preview",
        optional: false,
      },
      start: {
        kind: "parsed",
        parse: String,
        brief: "RFC3339 start of the window (default: 24 hours before --end)",
        optional: true,
      },
      end: {
        kind: "parsed",
        parse: String,
        brief: "RFC3339 end of the window (default: now)",
        optional: true,
      },
      activeAt: {
        kind: "parsed",
        parse: String,
        brief:
          "RFC3339 moment: show the alerts active then (not with --start/--end)",
        optional: true,
      },
      source: {
        kind: "parsed",
        parse: parseSource,
        brief: `Composite monitors only: ${VALID_SOURCES.join(", ")}`,
        optional: true,
      },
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
    },
    aliases: {},
  },
  docs: {
    brief: "Preview the alerts a monitor would have raised",
    fullDescription: [
      "Evaluate a monitor definition over a window and report the alerts it",
      "would have raised. Nothing is saved, so a monitor can be previewed before",
      "it exists.",
      "",
      "The file is a monitor in the versioned create shape (the body of",
      "`monitor create`). The name, description, actions and AI settings are",
      "ignored; a missing name is filled in. With no window flags the window is",
      "the 24 hours before now.",
      "",
      "--json prints alerts, evalWindow, evaluationIntervalSeconds and warnings.",
      "An invalid definition is refused with HTTP 422. An empty result does not",
      "tell a healthy monitor from an input query that returned no rows.",
      "",
      "Needs the preview API enabled for your account; without it the command",
      "says so.",
    ].join("\n"),
  },
});
