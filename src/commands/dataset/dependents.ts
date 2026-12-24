import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { getDatasetDependents } from "../../rest/dataset/get-dataset-dependents";
import {
  type DatasetDependentCounts,
  type DatasetDependentsResponse,
  type DatasetDependentSummary,
  DatasetDependentType,
} from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter, type Writer } from "../../lib/writer";
import { parseNonNegativeInt } from "../../lib/parsers";
import { createColumnHelper, formatTable } from "../../lib/formatters/table";
import { renderAsCSV } from "../../lib/formatters/csv";
import { validateDatasetId } from "./correlation-tag/parse";

type OutputFormat = "json" | "csv";

interface DependentsFlags {
  type?: DatasetDependentType;
  limit?: number;
  offset?: number;
  format?: OutputFormat;
  json?: boolean;
}

export interface DependentsDeps {
  loadConfig?: typeof loadConfig;
  getDatasetDependents?: typeof getDatasetDependents;
}

/** The API's largest page. */
export const MAX_LIMIT = 200;

/** Pages --type reads at most (MAX_LIMIT each) before it stops. */
export const MAX_FILTER_PAGES = 25;

export function parseLimit(value: string): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > MAX_LIMIT) {
    throw new Error(`Limit must be an integer between 1 and ${MAX_LIMIT}`);
  }
  return num;
}

/** Per type: the count key, its restricted count key, and display names. */
const TYPE_COUNTS: Record<
  DatasetDependentType,
  {
    total: keyof DatasetDependentCounts;
    restricted?: keyof DatasetDependentCounts;
    one: string;
    many: string;
  }
> = {
  [DatasetDependentType.Dataset]: {
    total: "datasets",
    restricted: "restrictedDatasets",
    one: "dataset",
    many: "datasets",
  },
  [DatasetDependentType.Monitor]: {
    total: "monitors",
    restricted: "restrictedMonitors",
    one: "monitor",
    many: "monitors",
  },
  [DatasetDependentType.Dashboard]: {
    total: "dashboards",
    restricted: "restrictedDashboards",
    one: "dashboard",
    many: "dashboards",
  },
  [DatasetDependentType.Worksheet]: {
    total: "worksheets",
    restricted: "restrictedWorksheets",
    one: "worksheet",
    many: "worksheets",
  },
  [DatasetDependentType.DataExportJob]: {
    total: "dataExportJobs",
    one: "data export job",
    many: "data export jobs",
  },
};

const ALL_TYPES = Object.values(DatasetDependentType);

function plural({
  count,
  type,
}: {
  count: number;
  type: DatasetDependentType;
}): string {
  const { one, many } = TYPE_COUNTS[type];
  return `${count} ${count === 1 ? one : many}`;
}

function restrictedCount({
  counts,
  type,
}: {
  counts: DatasetDependentCounts;
  type: DatasetDependentType;
}): number {
  const key = TYPE_COUNTS[type].restricted;
  return key === undefined ? 0 : counts[key];
}

/** Dependents of `type` the caller can view, across the full set. */
function viewableCount({
  counts,
  type,
}: {
  counts: DatasetDependentCounts;
  type: DatasetDependentType;
}): number {
  return counts[TYPE_COUNTS[type].total] - restrictedCount({ counts, type });
}

/** One line on the full set, e.g. "3 datasets, 1 monitor (1 you cannot view)". */
export function describeCounts({
  counts,
  type,
}: {
  counts: DatasetDependentCounts;
  type?: DatasetDependentType;
}): string {
  const types = type === undefined ? ALL_TYPES : [type];
  const parts = types
    .filter((t) => counts[TYPE_COUNTS[t].total] > 0)
    .map((t) => plural({ count: counts[TYPE_COUNTS[t].total], type: t }));
  const restricted = types.reduce(
    (sum, t) => sum + restrictedCount({ counts, type: t }),
    0,
  );
  const summary = parts.length > 0 ? parts.join(", ") : "none";
  return restricted > 0
    ? `${summary} (${restricted} you cannot view)`
    : summary;
}

/**
 * Read pages and keep the dependents of `type`. The API cannot filter by
 * type, and filtering one page would misreport the totals. The first page's
 * counts give how many of `type` the caller can view, so reading stops once
 * it has those (or `offset + limit` of them), at the last page, or after
 * MAX_FILTER_PAGES pages (`truncated`).
 */
async function fetchOfType({
  fetchPage,
  type,
  offset,
  limit,
}: {
  fetchPage: (page: {
    offset: number;
    limit: number;
  }) => Promise<DatasetDependentsResponse>;
  type: DatasetDependentType;
  offset: number;
  limit?: number;
}) {
  const first = await fetchPage({ offset: 0, limit: MAX_LIMIT });
  // Counts cover the full set on every page; the total is this type's.
  const typeTotal = viewableCount({ counts: first.dependentCounts, type });
  const responseOf = (
    dependents: DatasetDependentSummary[],
  ): DatasetDependentsResponse => ({
    dependents,
    meta: { totalCount: typeTotal },
    dependentCounts: first.dependentCounts,
  });
  if (typeTotal <= 0 || offset >= typeTotal) {
    return { response: responseOf([]), truncated: false };
  }

  const wanted = Math.min(
    typeTotal,
    limit === undefined ? typeTotal : offset + limit,
  );
  const matches: DatasetDependentSummary[] = [];
  let page = first;
  let read = 0;
  let truncated = false;
  for (let pages = 1; ; pages++) {
    matches.push(...page.dependents.filter((d) => d.dependentType === type));
    read += page.dependents.length;
    const { totalCount } = page.meta;
    const lastPage =
      page.dependents.length < MAX_LIMIT ||
      (totalCount >= 0 && read >= totalCount);
    if (lastPage || matches.length >= wanted) break;
    if (pages === MAX_FILTER_PAGES) {
      truncated = true;
      break;
    }
    page = await fetchPage({ offset: read, limit: MAX_LIMIT });
  }
  return { response: responseOf(matches.slice(offset, wanted)), truncated };
}

const col = createColumnHelper<DatasetDependentSummary>();

const COLUMNS = [
  col.accessor((row) => row.id, {
    header: "ID",
    format: (value) => chalk.cyan(value),
  }),
  col.accessor((row) => row.dependentType, {
    header: "TYPE",
    format: (value) => chalk.dim(value),
  }),
  col.accessor((row) => row.label, { header: "LABEL" }),
];

function writeTable({
  writer,
  datasetId,
  type,
  offset,
  response,
  truncated,
}: {
  writer: Writer;
  datasetId: string;
  type?: DatasetDependentType;
  offset: number;
  response: DatasetDependentsResponse;
  truncated: boolean;
}): void {
  const { dependents, meta, dependentCounts } = response;
  const kind = type === undefined ? "" : `${type} `;
  const counts = describeCounts({ counts: dependentCounts, type });
  if (dependents.length === 0) {
    // The matches are past the scanned window; the truncation warning says how to reach them.
    if (truncated) {
      writer.warn(
        `No ${kind}dependents${offset > 0 ? ` at --offset ${offset}` : ""} among the first ${MAX_FILTER_PAGES * MAX_LIMIT} dependents read; dataset ${datasetId} has ${counts}.`,
      );
      return;
    }
    if (offset > 0 && meta.totalCount > 0) {
      writer.warn(
        `No ${kind}dependents at --offset ${offset}; dataset ${datasetId} has ${meta.totalCount} you can view.`,
      );
      return;
    }
    writer.warn(
      counts === "none"
        ? `Dataset ${datasetId} has no ${kind}dependents.`
        : `Dataset ${datasetId} has no ${kind}dependents you can view: ${counts}.`,
    );
    return;
  }

  writer.write(chalk.green(`Dataset ${datasetId} dependents: ${counts}\n`));
  writer.write(
    formatTable(dependents, COLUMNS, { maxWidth: Number.POSITIVE_INFINITY }),
  );
  const next = offset + dependents.length;
  if (meta.totalCount >= 0 && next < meta.totalCount) {
    // Past the scan cap, the same --type read could not reach the next page.
    writer.info(
      truncated
        ? `\nShowing ${offset + 1}-${next} of ${meta.totalCount}.`
        : `\nShowing ${offset + 1}-${next} of ${meta.totalCount}. Use --offset ${next} to see more.`,
    );
  }
}

export async function dependents(
  this: LocalContext,
  flags: DependentsFlags,
  datasetId: string,
  deps: DependentsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getDatasetDependents: getDependents = getDatasetDependents,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    validateDatasetId(datasetId);
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  const offset = flags.offset ?? 0;
  let response: DatasetDependentsResponse;
  let truncated = false;
  try {
    const config = loadConfigImpl();
    writer.info("Fetching dependents...");
    const fetchPage = (page: { offset: number; limit: number }) =>
      getDependents({ config, id: datasetId, ...page });

    if (flags.type === undefined) {
      response = await getDependents({
        config,
        id: datasetId,
        offset: flags.offset,
        limit: flags.limit,
      });
    } else {
      const result = await fetchOfType({
        fetchPage,
        type: flags.type,
        offset,
        limit: flags.limit,
      });
      response = result.response;
      truncated = result.truncated;
      if (truncated) {
        const message = `Read the first ${MAX_FILTER_PAGES * MAX_LIMIT} dependents only; ${flags.type} dependents after them are not shown. Use --offset and --limit without --type to page through the rest.`;
        if (format === undefined) writer.warn(message);
        else writer.error(message);
      }
    }
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      writer.error(`Dataset not found: ${datasetId}`);
    } else {
      writer.error(`Error: ${await formatApiError(error)}`);
    }
    process.exitCode = 1;
    return;
  }

  if (format === "json") {
    writer.write(JSON.stringify(response, null, 2));
    return;
  }
  if (format === "csv") {
    writer.write(
      renderAsCSV(
        response.dependents.map((d) => ({
          id: d.id,
          label: d.label,
          dependentType: d.dependentType,
        })),
      ),
    );
    return;
  }
  writeTable({
    writer,
    datasetId,
    type: flags.type,
    offset,
    response,
    truncated,
  });
}

export const dependentsCommand = defineCommand({
  experimental: true,
  loader: async () => dependents,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "datasetId", brief: "Dataset ID", parse: String },
      ],
    },
    flags: {
      type: {
        kind: "enum",
        values: ALL_TYPES,
        brief: "Only show dependents of this type",
        optional: true,
      },
      limit: {
        kind: "parsed",
        parse: parseLimit,
        brief: `Maximum number of dependents to return (1-${MAX_LIMIT}; default 50, or all with --type)`,
        optional: true,
      },
      offset: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Skip this many dependents",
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
        brief: "Output as JSON (shorthand for --format json)",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "List what depends on a dataset",
    fullDescription: [
      "List the datasets, monitors, dashboards, worksheets and data export jobs",
      "that read a dataset, via GET /v1/datasets/{id}/dependents.",
      "",
      "Datasets are one hop only: if C reads B and B reads A, A lists B but not",
      "C. Run the command again on B to go further. Dashboard and worksheet",
      "results can be up to 15 minutes stale.",
      "",
      "Dependents you cannot view are not listed, but they are counted. JSON",
      "output carries dependentCounts for every type.",
      "",
      `--type filters on the client and reads at most ${MAX_FILTER_PAGES * MAX_LIMIT} dependents.`,
      "--offset and --limit then apply to the dependents of that type, and",
      "without --limit it returns every one it finds rather than a page of 50.",
      "JSON meta.totalCount is the number of that type you can view, while",
      "dependentCounts still covers every type.",
      "",
      "Check the dependents before `observe dataset delete` or a definition",
      "change with `observe dataset update`.",
    ].join("\n"),
  },
});
