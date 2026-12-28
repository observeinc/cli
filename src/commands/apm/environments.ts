import chalk from "chalk";
import { listApmEnvironments } from "../../rest/apm/list-apm-environments";
import {
  type ApmEnvironmentEntry,
  type ApmEnvironmentsListResponse,
  ListApmEnvironmentsOrderByParameter,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";
import { resolveWindow, timeWindowFlags } from "../../lib/time-window";
import { formatWindow, paginationHint, parseApmLimit } from "./apm-utils";

// Field selectors match the API/JSON field names.
const AVAILABLE_FIELDS = [
  "environment",
  "serviceNamespaces",
  "truncated",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["environment", "serviceNamespaces"];

interface ListApmEnvironmentsFlags extends ListKitFlags {
  environment?: string;
  start?: string;
  end?: string;
  interval?: string;
  sort?: ListApmEnvironmentsOrderByParameter;
  fields?: FieldName[];
}

export interface ListApmEnvironmentsDeps {
  loadConfig?: typeof loadConfig;
  listApmEnvironments?: typeof listApmEnvironments;
}

/**
 * One column per `--fields` name, in `AVAILABLE_FIELDS` order. Json prints the
 * whole response and csv the environments as returned, so the columns decide
 * the table and the header of an empty csv result.
 */
const COLUMNS: ColumnSpec<ApmEnvironmentEntry>[] = [
  {
    key: "environment",
    header: "ENVIRONMENT",
    value: (row) => row.environment,
  },
  {
    key: "serviceNamespaces",
    header: "SERVICE NAMESPACES",
    value: (row) => row.serviceNamespaces,
    table: {
      value: (row) => {
        const joined = row.serviceNamespaces.join(", ") || "-";
        return row.truncated ? `${joined} (truncated)` : joined;
      },
    },
  },
  {
    key: "truncated",
    header: "TRUNCATED",
    value: (row) => row.truncated,
    table: { value: (row) => (row.truncated ? "yes" : "no") },
  },
];

const DEFAULT_DEPS = { loadConfig, listApmEnvironments };

async function fetchPage(
  query: { announce: () => void },
  flags: ListApmEnvironmentsFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<ApmEnvironmentEntry, ApmEnvironmentsListResponse>> {
  const config = deps.loadConfig();
  query.announce();

  const { startTime, endTime } = resolveWindow(flags);

  // The raw flags go out as given, so an omitted --limit or --offset stays
  // omitted on the wire and the server applies its own defaults.
  const response = await deps.listApmEnvironments({
    config,
    environment: flags.environment,
    startTime,
    endTime,
    limit: flags.limit,
    offset: flags.offset,
    orderBy: flags.sort,
  });

  const rows = response.environments;
  const { meta } = response;
  return {
    rows,
    total: meta.totalCount >= 0 ? meta.totalCount : undefined,
    // The hint follows the server's effective page size, which reflects any
    // clamping, not the size that was asked for.
    nextOffset: paginationHint(meta, rows.length)
      ? meta.offset + meta.limit
      : null,
    envelope: response,
  };
}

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

const SORT_VALUES = Object.values(ListApmEnvironmentsOrderByParameter);

const spec: ListCommandSpec<
  ApmEnvironmentEntry,
  ListApmEnvironmentsFlags,
  typeof DEFAULT_DEPS,
  ApmEnvironmentsListResponse
> = {
  noun: "APM environment",
  docs: {
    brief: "List APM deployment environments and their service namespaces",
    fullDescription: [
      "List deployment environments with active telemetry in the window, each with",
      "the set of service namespaces observed in it. Use this to discover valid",
      "--environment values for `apm invocation-graph` and `apm service list`.",
      "",
      "The query window defaults to the last hour (filled server-side). Use",
      "--interval <duration> (e.g. 4h, 7d) for a relative window, or --start/--end",
      "(ISO 8601) for an absolute one.",
    ].join("\n"),
  },
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    environment: {
      kind: "parsed",
      parse: String,
      brief:
        "Filter to an exact deployment.environment.name (no prefix matching)",
      optional: true,
    },
    ...timeWindowFlags,
    sort: {
      kind: "enum",
      values: SORT_VALUES,
      brief:
        "Sort field; prefix with - for descending, e.g. --sort=-environment",
      optional: true,
    },
    fields: {
      kind: "parsed",
      parse: parseFields,
      brief: `Comma-separated list of fields: ${AVAILABLE_FIELDS.join(", ")}`,
      optional: true,
    },
  },
  aliases: { s: "sort" },
  exampleRow: {
    environment: "prod",
    serviceNamespaces: ["shop", "payments"],
    truncated: false,
  },
  // `--limit` has no default: an omitted one is left to the server. The kit's
  // default is never used, because every page sets `nextOffset` itself.
  paginate: () => "offset",
  defaultLimit: 100000,
  parseLimit: parseApmLimit,
  limitBrief: "Maximum number of environments to return (1-100000)",
  status: "Listing APM environments...",
  // Json is the whole response, also when it has no environments.
  json: ({ page }) => page.envelope,
  summary: ({ rows, page }) =>
    chalk.green(`Found ${rows.length} environment(s)`) +
    chalk.dim(
      page.envelope ? ` — ${formatWindow(page.envelope.interval)}` : "",
    ) +
    "\n",
  exampleEnvelope: (rows) => ({
    interval: {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    },
    environments: rows,
    meta: { totalCount: rows.length, limit: 100, offset: 0 },
  }),
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const environments = createListRunner(spec);

export const environmentsCommand = defineListCommand(spec);
