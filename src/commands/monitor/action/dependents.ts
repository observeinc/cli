import chalk from "chalk";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { getMonitorActionDependents } from "../../../rest/monitor-action/get-monitor-action-dependents";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { parseNonNegativeInt } from "../../../lib/parsers";
import { formatTable, createColumnHelper } from "../../../lib/formatters/table";
import { renderAsCSV } from "../../../lib/formatters/csv";
import type { MonitorActionDependent } from "../../../rest/generated";
import { parseActionId } from "./action-utils";

type OutputFormat = "json" | "csv";

interface DependentsFlags {
  limit?: number;
  offset?: number;
  format?: OutputFormat;
  json?: boolean;
}

export interface DependentsDeps {
  loadConfig?: typeof loadConfig;
  getMonitorActionDependents?: typeof getMonitorActionDependents;
}

const col = createColumnHelper<MonitorActionDependent>();
const COLUMNS = [
  col.accessor((row) => row.dependentType, { header: "TYPE" }),
  col.accessor((row) => row.id, { header: "ID" }),
  col.accessor((row) => row.label, { header: "NAME" }),
];

export async function dependents(
  this: LocalContext,
  flags: DependentsFlags,
  actionId: string,
  deps: DependentsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getMonitorActionDependents: getImpl = getMonitorActionDependents,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const id = parseActionId(actionId);
    const config = loadConfigImpl();

    writer.info("Fetching dependents...");

    const result = await getImpl({
      config,
      id,
      limit: flags.limit,
      offset: flags.offset,
    });

    if (format === "json") {
      writer.write(JSON.stringify(result, null, 2));
      return;
    }
    const c = result.dependentCounts;
    const notes: string[] = [];
    if (c.restrictedMonitors > 0 || c.restrictedDatasets > 0) {
      notes.push(
        `${c.restrictedMonitors} monitor(s) and ${c.restrictedDatasets} dataset(s) are hidden from you.`,
      );
    }
    const shown = (flags.offset ?? 0) + result.dependents.length;
    if (result.meta.totalCount > shown) {
      notes.push(
        `Showing ${result.dependents.length} of ${result.meta.totalCount} dependents. Use --offset ${shown} to see the next page.`,
      );
    }
    if (result.datasetHealthDefault) {
      notes.push(
        "This is the account's default unhealthy-dataset notification.",
      );
    }

    if (format === "csv") {
      writer.write(renderAsCSV(result.dependents));
      // The list is partial when dependents are hidden, and CSV has no field
      // for that, so send the notes to stderr and keep stdout parseable.
      for (const note of notes) process.stderr.write(`${note}\n`);
      return;
    }

    writer.write(
      chalk.bold(
        `Action ${id}: ${c.monitors} monitor(s), ${c.datasets} dataset(s)`,
      ),
    );
    for (const note of notes) writer.warn(note);
    if (result.dependents.length > 0) {
      writer.write(formatTable(result.dependents, COLUMNS));
    }
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const dependentsCommand = defineCommand({
  experimental: true,
  loader: async () => dependents,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "actionId", brief: "Monitor action ID", parse: String },
      ],
    },
    flags: {
      limit: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Maximum number of dependents to return",
        optional: true,
      },
      offset: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Offset for pagination (skip this many results)",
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
    brief: "List the monitors and datasets that use a shared action",
    fullDescription: [
      "List what a delete of the action would affect: the monitors that bind it",
      "and the datasets that send their unhealthy notification through it.",
      "",
      "Warnings say when dependents are hidden from you, when more pages exist,",
      "or when the action is the account's default unhealthy-dataset",
      "notification. With --format csv they go to stderr.",
    ].join("\n"),
  },
});
