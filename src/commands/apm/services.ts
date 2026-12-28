import chalk from "chalk";
import { listApmServices } from "../../rest/apm/list-apm-services";
import {
  type ApmService,
  type ApmServicesListResponse,
  ListApmServicesOrderByParameter,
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
import {
  formatLatency,
  formatRate,
  formatWindow,
  paginationHint,
  parseApmLimit,
} from "./apm-utils";

// Field selectors match the API/JSON field names (consistent with --sort).
const AVAILABLE_FIELDS = [
  "serviceName",
  "environment",
  "serviceNamespace",
  "type",
  "language",
  "invocationRatePerSecond",
  "errorRatePerSecond",
  "durationP95Seconds",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "serviceName",
  "environment",
  "serviceNamespace",
  "invocationRatePerSecond",
  "errorRatePerSecond",
  "durationP95Seconds",
];

interface ListApmServicesFlags extends ListKitFlags {
  serviceName?: string;
  environment?: string;
  serviceNamespace?: string;
  start?: string;
  end?: string;
  interval?: string;
  expand?: boolean;
  sort?: ListApmServicesOrderByParameter;
  fields?: FieldName[];
}

export interface ListApmServicesDeps {
  loadConfig?: typeof loadConfig;
  listApmServices?: typeof listApmServices;
}

/**
 * One column per `--fields` name, in `AVAILABLE_FIELDS` order. Json prints the
 * whole response and csv the services as returned, so the columns decide the
 * table and the header of an empty csv result.
 */
const COLUMNS: ColumnSpec<ApmService>[] = [
  { key: "serviceName", header: "SERVICE", value: (row) => row.serviceName },
  {
    key: "environment",
    header: "ENVIRONMENT",
    value: (row) => row.environment,
  },
  {
    key: "serviceNamespace",
    header: "NAMESPACE",
    value: (row) => row.serviceNamespace,
    table: { value: (row) => row.serviceNamespace ?? "-" },
  },
  {
    key: "type",
    header: "TYPE",
    value: (row) => row.type,
    table: { value: (row) => row.type ?? "-" },
  },
  {
    key: "language",
    header: "LANGUAGE",
    value: (row) => row.language,
    table: { value: (row) => row.language ?? "-" },
  },
  {
    key: "invocationRatePerSecond",
    header: "INV/S",
    value: (row) => row.redMetrics.invocationRatePerSecond,
    table: { format: formatRate },
  },
  {
    key: "errorRatePerSecond",
    header: "ERR/S",
    value: (row) => row.redMetrics.errorRatePerSecond,
    table: { format: formatRate },
  },
  {
    key: "durationP95Seconds",
    header: "P95(S)",
    value: (row) => row.redMetrics.durationP95Seconds,
    table: { format: formatLatency },
  },
];

const DEFAULT_DEPS = { loadConfig, listApmServices };

async function fetchPage(
  query: { announce: () => void },
  flags: ListApmServicesFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<ApmService, ApmServicesListResponse>> {
  const config = deps.loadConfig();
  query.announce();

  const { startTime, endTime } = resolveWindow(flags);

  // The raw flags go out as given, so an omitted --limit or --offset stays
  // omitted on the wire and the server applies its own defaults.
  const response = await deps.listApmServices({
    config,
    serviceName: flags.serviceName,
    environment: flags.environment,
    serviceNamespace: flags.serviceNamespace,
    startTime,
    endTime,
    expand: flags.expand,
    limit: flags.limit,
    offset: flags.offset,
    orderBy: flags.sort,
  });

  const rows = response.services;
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

const SORT_VALUES = Object.values(ListApmServicesOrderByParameter);

const spec: ListCommandSpec<
  ApmService,
  ListApmServicesFlags,
  typeof DEFAULT_DEPS,
  ApmServicesListResponse
> = {
  noun: "APM service",
  docs: {
    brief: "List APM services with RED metrics",
    fullDescription: [
      "List services (one row per service) with a RED-metrics snapshot: invocation",
      "rate per second, errors per second, and p95 latency. Filters are",
      "exact-match on --service-name, --environment, and --service-namespace;",
      "an omitted filter matches all.",
      "",
      "The query window defaults to the last hour (filled server-side). Use",
      "--interval <duration> (e.g. 4h, 7d) for a relative window, or --start/--end",
      "(ISO 8601) for an absolute one.",
    ].join("\n"),
  },
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    serviceName: {
      kind: "parsed",
      parse: String,
      brief: "Filter to an exact service.name",
      optional: true,
    },
    environment: {
      kind: "parsed",
      parse: String,
      brief:
        "Filter to an exact deployment.environment.name (no prefix matching)",
      optional: true,
    },
    serviceNamespace: {
      kind: "parsed",
      parse: String,
      brief: "Filter to an exact service.namespace",
      optional: true,
    },
    ...timeWindowFlags,
    expand: {
      kind: "boolean",
      brief:
        "Include a per-bucket redMetrics.series[] in each row (caps limit at 100)",
      optional: true,
    },
    sort: {
      kind: "enum",
      values: SORT_VALUES,
      brief:
        "Sort field; prefix with - for descending, e.g. --sort=-durationP95Seconds",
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
    serviceName: "checkout",
    environment: "prod",
    serviceNamespace: null,
    type: null,
    language: null,
    redMetrics: {
      interval: {
        startTime: "2026-07-03T00:00:00.000Z",
        endTime: "2026-07-03T01:00:00.000Z",
      },
      invocationRatePerSecond: 12.5,
      errorRatePerSecond: 0.1,
      durationP95Seconds: 0.234,
    },
    related: { correlationTags: {}, metrics: [] },
  },
  // `--limit` has no default: an omitted one is left to the server. The kit's
  // default is never used, because every page sets `nextOffset` itself.
  paginate: () => "offset",
  defaultLimit: 100000,
  parseLimit: parseApmLimit,
  limitBrief: "Maximum number of services to return (1-100000)",
  status: "Listing APM services...",
  // Json is the whole response, also when it has no services.
  json: ({ page }) => page.envelope,
  summary: ({ rows, page }) =>
    chalk.green(`Found ${rows.length} service(s)`) +
    chalk.dim(
      page.envelope ? ` — ${formatWindow(page.envelope.interval)}` : "",
    ) +
    "\n",
  exampleEnvelope: (rows) => ({
    interval: {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    },
    services: rows,
    meta: { totalCount: rows.length, limit: 100, offset: 0 },
  }),
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const services = createListRunner(spec);

export const servicesCommand = defineListCommand(spec);
