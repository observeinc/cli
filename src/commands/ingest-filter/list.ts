import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { listIngestFilters } from "../../rest/ingest-filter/list-ingest-filters";
import type { IngestFiltersResource } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { celMatchesInsensitive, combineFilters } from "../../lib/cel";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseNonNegativeInt } from "../../lib/parsers";
import { createColumnHelper, formatTable } from "../../lib/formatters/table";
import { renderAsCSV } from "../../lib/formatters/csv";
import { parseDatasetId } from "./parsers";

interface ListIngestFilterFlags {
  match?: string;
  dataset?: string;
  enabled?: boolean;
  expand?: boolean;
  limit: number;
  offset?: number;
  format?: "json" | "csv";
  json?: boolean;
}

export interface ListIngestFilterDeps {
  loadConfig?: typeof loadConfig;
  listIngestFilters?: typeof listIngestFilters;
}

function formatDropRate(rate: number) {
  if (rate === 0) return "0%";
  if (rate === 1) return "100%";
  const pct = rate * 100;
  if (pct < 0.01) return "<0.01%";
  if (pct > 99.99) return ">99.99%";
  return `${Number(pct.toFixed(2))}%`;
}

const col = createColumnHelper<IngestFiltersResource>();

const columns = [
  col.accessor((row) => row.id, {
    header: "ID",
    format: (value) => chalk.cyan(value),
  }),
  col.accessor((row) => row.label, { header: "LABEL" }),
  col.accessor(
    (row) => row.sourceDataset.record?.label ?? row.sourceDataset.id,
    {
      header: "DATASET",
    },
  ),
  col.accessor((row) => formatDropRate(row.dropRate), {
    header: "DROP RATE",
  }),
  col.accessor((row) => row.enabled, {
    header: "STATUS",
    format: (enabled) =>
      enabled ? chalk.green("enabled") : chalk.yellow("disabled"),
  }),
  col.accessor((row) => row.pipeline.replace(/[\r\n]+/g, " "), {
    header: "PIPELINE",
    flex: true,
  }),
];

export async function list(
  this: LocalContext,
  flags: ListIngestFilterFlags,
  deps: ListIngestFilterDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listIngestFilters: listIngestFiltersImpl = listIngestFilters,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();
    writer.info("Fetching ingest filters...");

    const response = await listIngestFiltersImpl({
      config,
      filter: combineFilters([
        flags.match && celMatchesInsensitive("label", flags.match),
        flags.dataset != null && `sourceDataset.id == ${flags.dataset}`,
        flags.enabled != null && `enabled == ${flags.enabled}`,
      ]),
      expand: flags.expand,
      offset: flags.offset,
      limit: flags.limit,
    });
    const filters = response.ingestFilters;

    if (format === "json") {
      writer.write(JSON.stringify(filters, null, 2));
      return;
    }

    if (format === "csv") {
      writer.write(renderAsCSV(filters));
      return;
    }

    if (filters.length === 0) {
      writer.warn("No ingest filters found.");
      return;
    }

    const totalCount = response.meta.totalCount;
    const summary =
      totalCount >= 0
        ? `Found ${filters.length} ingest filter(s) (${totalCount} total):\n`
        : `Found ${filters.length} ingest filter(s):\n`;
    writer.write(chalk.green(summary));
    writer.write(formatTable(filters, columns));

    const nextOffset = (flags.offset ?? 0) + filters.length;
    const more =
      totalCount >= 0
        ? nextOffset < totalCount
        : filters.length === flags.limit;
    if (more) {
      writer.info(
        `\nMore results may be available. Use --offset ${nextOffset} to see the next page.`,
      );
    }
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

const MIN_LIMIT = 1;
const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

export function parseLimit(value: string) {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < MIN_LIMIT || limit > MAX_LIMIT) {
    throw new Error(`Limit must be between ${MIN_LIMIT} and ${MAX_LIMIT}`);
  }
  return limit;
}

export const listCommand = defineCommand({
  loader: async () => list,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      match: {
        kind: "parsed",
        parse: String,
        brief: "Filter by label substring (case-insensitive)",
        optional: true,
      },
      dataset: {
        kind: "parsed",
        parse: parseDatasetId,
        brief: "Only filters on this source dataset ID",
        optional: true,
      },
      enabled: {
        kind: "boolean",
        brief: "Only enabled (--enabled) or disabled (--no-enabled) filters",
        optional: true,
      },
      expand: {
        kind: "boolean",
        brief: "Include the source dataset name",
        optional: true,
      },
      limit: {
        kind: "parsed",
        parse: parseLimit,
        brief: `Maximum number of ingest filters to return (${MIN_LIMIT}-${MAX_LIMIT})`,
        default: String(DEFAULT_LIMIT),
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
    aliases: { l: "limit" },
  },
  docs: {
    brief: "List ingest filters",
    fullDescription:
      "List one page of ingest filters.\n\n" +
      "Examples:\n" +
      "  observe ingest-filter list --dataset 41000001 --enabled",
  },
});
