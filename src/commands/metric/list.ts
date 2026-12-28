import chalk from "chalk";
import { listMetrics, type MetricMatch } from "../../rest/metric/list-metrics";
import { MetricStatus, MetricType } from "../../rest/generated";
import {
  celFuzzyContains,
  celHasCorrelationTag,
  combineFilters,
} from "../../lib/cel";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

interface ListMetricsFlags extends ListKitFlags {
  match: string;
  correlationTagKey?: string;
  correlationTagValue?: string;
  fields?: FieldName[];
}

/**
 * The two correlation-tag flags must be supplied together: a value without
 * a key has no meaning, and a key without a value cannot build a
 * `hasCorrelationTag()` predicate.
 */
export function validateMetricFlags(flags: ListMetricsFlags): void {
  if (flags.correlationTagValue != null && flags.correlationTagKey == null) {
    throw new Error("--correlation-tag-value requires --correlation-tag-key");
  }
  if (flags.correlationTagKey != null && flags.correlationTagValue == null) {
    throw new Error("--correlation-tag-key requires --correlation-tag-value");
  }
}

const AVAILABLE_FIELDS = [
  "name",
  "datasetId",
  "nameWithPath",
  "description",
  "type",
  "unit",
  "aggregate",
  "rollup",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["datasetId", "name", "type"];

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<MetricMatch>[] = [
  { key: "name", header: "NAME", value: (row) => row.metric.name },
  {
    key: "datasetId",
    header: "DATASET ID",
    value: (row) => row.datasetId,
    table: { format: (value: string) => chalk.cyan(value) },
  },
  {
    key: "nameWithPath",
    header: "PATH",
    value: (row) => row.metric.nameWithPath,
  },
  {
    key: "description",
    header: "DESCRIPTION",
    value: (row) => row.metric.description,
    table: { flex: true },
  },
  {
    key: "type",
    header: "TYPE",
    value: (row) => row.metric.type,
    table: {
      format: (value: MetricType | "") =>
        value ? chalk.blue(value) : chalk.dim("-"),
    },
  },
  { key: "unit", header: "UNIT", value: (row) => row.metric.unit || "-" },
  {
    key: "aggregate",
    header: "AGGREGATE",
    value: (row) => row.metric.aggregate,
  },
  { key: "rollup", header: "ROLLUP", value: (row) => row.metric.rollup },
];

/** `numSearched` from the response; -1 means the API did not say. */
interface MetricEnvelope {
  numSearched: number;
}

// Backends are injected via the optional `deps` parameter so tests can swap
// in stubs without using `mock.module`, which is process-global in bun and
// leaks across test files.
export interface ListMetricsDeps {
  loadConfig?: typeof loadConfig;
  listMetrics?: typeof listMetrics;
}

const DEFAULT_DEPS: Required<ListMetricsDeps> = { loadConfig, listMetrics };

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListMetricsFlags,
  deps: Required<ListMetricsDeps>,
): Promise<ListPage<MetricMatch, MetricEnvelope>> {
  const config = deps.loadConfig();
  query.announce();

  const correlationTagKey = flags.correlationTagKey;
  const correlationTagValue = flags.correlationTagValue;

  // Assemble the CEL filter here so the REST helper stays a thin wrapper:
  // a case-insensitive substring on `name` AND'd with an optional
  // `hasCorrelationTag()` predicate.
  const filter = combineFilters([
    flags.match !== "" ? celFuzzyContains("name", flags.match) : undefined,
    correlationTagKey != null && correlationTagValue != null
      ? celHasCorrelationTag(correlationTagKey, correlationTagValue)
      : undefined,
  ]);
  const response = await deps.listMetrics({
    config,
    filter,
    limit: query.limit,
    // Left out of the request when --offset is not given.
    offset: flags.offset,
  });

  return {
    rows: response.matches,
    envelope: { numSearched: Number(response.numSearched) },
  };
}

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

function parseFields(value: string): FieldName[] {
  const fields = value.split(",").map((f) => f.trim()) as FieldName[];
  for (const field of fields) {
    if (!AVAILABLE_FIELDS.includes(field)) {
      throw new Error(
        `Invalid field: "${field}". Available fields: ${AVAILABLE_FIELDS.join(", ")}`,
      );
    }
  }
  return fields;
}

const spec: ListCommandSpec<
  MetricMatch,
  ListMetricsFlags,
  Required<ListMetricsDeps>,
  MetricEnvelope
> = {
  noun: "metric",
  status: "Searching metrics...",
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  validate: validateMetricFlags,
  // `numSearched: "-1"` signals "unknown" since the REST endpoint doesn't
  // report a searched-population count.
  summary: ({ rows, page }) => {
    const searched = page.envelope?.numSearched ?? -1;
    return chalk.green(
      searched >= 0
        ? `Found ${rows.length} metric(s) (${searched} searched):\n`
        : `Found ${rows.length} metric(s):\n`,
    );
  },
  exampleEnvelope: (rows) => ({ numSearched: rows.length }),
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Search metrics by name",
      default: "",
    },
    correlationTagKey: {
      kind: "parsed",
      parse: String,
      brief:
        "Filter metrics by correlation tag key (must be paired with --correlation-tag-value)",
      optional: true,
    },
    correlationTagValue: {
      kind: "parsed",
      parse: String,
      brief:
        "Filter metrics by correlation tag value (requires --correlation-tag-key)",
      optional: true,
    },
    fields: {
      kind: "parsed",
      parse: parseFields,
      brief: `Comma-separated list of fields to display (${AVAILABLE_FIELDS.join(", ")})`,
      optional: true,
    },
  },
  aliases: {
    m: "match",
  },
  exampleRow: {
    datasetId: "41000401",
    metric: {
      name: "http_requests_total",
      nameWithPath: "http_requests_total (Metrics/HTTP)",
      description: "Requests served",
      type: MetricType.CumulativeCounter,
      unit: "",
      aggregate: "sum",
      rollup: "rate",
      state: MetricStatus.Active,
      interval: null,
      userDefined: false,
    },
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "Search and list metrics in Observe",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
