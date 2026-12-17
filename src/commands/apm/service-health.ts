import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { listApmServicesHealth } from "../../rest/apm/list-apm-services-health";
import {
  type ApmServiceHealthEntry,
  ListApmServicesHealthOrderByParameter,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { makeFieldListParser, parseNonNegativeInt } from "../../lib/parsers";
import {
  formatTable,
  createColumnHelper,
  type ColumnDef,
} from "../../lib/formatters/table";
import { renderAsCSV } from "../../lib/formatters/csv";
import { resolveWindow, timeWindowFlags } from "../../lib/time-window";
import {
  CATALOG_SERVICE_TYPES,
  type CatalogServiceType,
  type ListOutputFormat,
  describeOffsetPastEnd,
  formatCountOfTotal,
  formatNamespace,
  formatWindow,
  isOffsetPastEnd,
  paginationHint,
  parseApmLimit,
} from "./apm-utils";

// Field selectors match the API/JSON field names (consistent with --sort).
const AVAILABLE_FIELDS = [
  "serviceName",
  "environment",
  "serviceNamespace",
  "serviceType",
  "healthState",
  "monitorCount",
  "activeAlertCount",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [...AVAILABLE_FIELDS];

interface ListApmServiceHealthFlags {
  serviceName?: string;
  environment?: string;
  serviceNamespace?: string;
  serviceType?: CatalogServiceType;
  start?: string;
  end?: string;
  interval?: string;
  limit?: number;
  offset?: number;
  sort?: ListApmServicesHealthOrderByParameter;
  fields?: FieldName[];
  format?: ListOutputFormat;
  json?: boolean;
}

export interface ListApmServiceHealthDeps {
  loadConfig?: typeof loadConfig;
  listApmServicesHealth?: typeof listApmServicesHealth;
}

const col = createColumnHelper<ApmServiceHealthEntry>();

const FIELD_COLUMNS = {
  serviceName: col.accessor((row) => row.serviceName, {
    header: "SERVICE",
  }),
  environment: col.accessor((row) => row.environment, {
    header: "ENVIRONMENT",
  }),
  serviceNamespace: col.accessor(
    (row) => formatNamespace(row.serviceNamespace),
    {
      header: "NAMESPACE",
    },
  ),
  serviceType: col.accessor((row) => row.serviceType, { header: "TYPE" }),
  healthState: col.accessor((row) => row.health.healthState, {
    header: "HEALTH",
  }),
  monitorCount: col.accessor((row) => String(row.health.monitorCount), {
    header: "MONITORS",
  }),
  activeAlertCount: col.accessor((row) => String(row.health.activeAlertCount), {
    header: "ACTIVE ALERTS",
  }),
} satisfies Record<FieldName, ColumnDef<ApmServiceHealthEntry>>;

export async function serviceHealth(
  this: LocalContext,
  flags: ListApmServiceHealthFlags,
  deps: ListApmServiceHealthDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listApmServicesHealth: listApmServicesHealthImpl = listApmServicesHealth,
  } = deps;
  const { process, writer: _writer } = this;

  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();

    writer.info("Listing APM service health...");

    const { startTime, endTime } = resolveWindow(flags);

    const response = await listApmServicesHealthImpl({
      config,
      serviceName: flags.serviceName,
      environment: flags.environment,
      serviceNamespace: flags.serviceNamespace,
      serviceType: flags.serviceType,
      startTime,
      endTime,
      limit: flags.limit,
      offset: flags.offset,
      orderBy: flags.sort,
    });

    const rows = response.servicesHealth;

    if (format === "json") {
      writer.write(JSON.stringify(response, null, 2));
      return;
    }

    if (format === "csv") {
      writer.write(renderAsCSV(rows));
      return;
    }

    if (rows.length === 0) {
      writer.warn(
        isOffsetPastEnd(response.meta)
          ? describeOffsetPastEnd(response.meta, "services")
          : "No APM services matched the filters.",
      );
      return;
    }

    writer.write(
      chalk.green(
        `Found ${formatCountOfTotal(rows.length, response.meta)} service(s)`,
      ) +
        chalk.dim(` — ${formatWindow(response.interval)}`) +
        "\n",
    );

    const fieldNames = flags.fields ?? DEFAULT_FIELDS;
    const columns = fieldNames.map((field) => FIELD_COLUMNS[field]);
    writer.write(formatTable(rows, columns));

    const hint = paginationHint(response.meta, rows.length);
    if (hint) writer.info(`\n${hint}`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

const SORT_VALUES = Object.values(ListApmServicesHealthOrderByParameter);

export const serviceHealthCommand = defineCommand({
  experimental: true,
  loader: async () => serviceHealth,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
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
      serviceType: {
        kind: "enum",
        values: CATALOG_SERVICE_TYPES,
        brief: "Filter to one catalog type. Omit for every type",
        optional: true,
      },
      ...timeWindowFlags,
      limit: {
        kind: "parsed",
        parse: parseApmLimit,
        brief: "Maximum number of services to return (1-100000)",
        optional: true,
      },
      offset: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Offset for pagination (skip this many results)",
        optional: true,
      },
      sort: {
        kind: "enum",
        values: SORT_VALUES,
        brief:
          "Sort field; prefix with - for descending, e.g. --sort=-healthState",
        optional: true,
      },
      fields: {
        kind: "parsed",
        parse: makeFieldListParser(AVAILABLE_FIELDS),
        brief: `Comma-separated list of fields: ${AVAILABLE_FIELDS.join(", ")}`,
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
    aliases: {
      s: "sort",
      l: "limit",
    },
  },
  docs: {
    brief: "List APM services with their monitoring health",
    fullDescription: [
      "List one health row per service: how many monitors watch it, how many of",
      "its alerts are active at the end of the window, and a worst-wins health",
      "state (Critical, Error, Warning, NoData, Healthy, Unmonitored). Filters are",
      "exact-match; an omitted filter matches all. Use --sort=-healthState to list",
      "the unhealthiest services first.",
      "",
      "Counts only, never monitor or alert details. Use `apm service-alert list`",
      "for the alerts behind a row and `apm service-monitor list` for the monitors",
      "that watch it. This command returns no RED metrics; use `apm service list`",
      "for those.",
      "",
      "To look up a row's alerts or monitors, copy its SERVICE, ENVIRONMENT,",
      "NAMESPACE and TYPE. Pass the TYPE for a database or messaging row, e.g.",
      "`apm service-monitor list --service-name orders-db --environment prod",
      "--service-namespace shop --service-type Database`.",
      "",
      "Unmonitored is not Healthy: no monitor watches the service, so the absence",
      "of alerts says nothing. monitorCount ignores the window; activeAlertCount",
      "is a snapshot at the window end. Counts cover every monitor and alert in",
      "the account, including ones you cannot open.",
      "",
      "The query window defaults to the last hour (filled server-side). Use",
      "--interval <duration> (e.g. 4h, 7d) for a relative window, or --start/--end",
      "(ISO 8601) for an absolute one.",
      "",
      "This command prints - in the NAMESPACE column for a service with no",
      "service.namespace (the API sends an empty string). The alert and monitor",
      "lookups for one service need a namespace, so they cannot list those services",
      "yet.",
      "",
      "--format csv prints the raw rows (one header line, then one line per",
      "service) without status lines, and ignores --fields. The health counts are",
      "one JSON-encoded column, and an empty namespace stays empty.",
    ].join("\n"),
  },
});
