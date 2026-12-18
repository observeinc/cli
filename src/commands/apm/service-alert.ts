import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { listApmServiceAlerts } from "../../rest/apm/list-apm-service-alerts";
import type { ApmServiceAlertsListResponse } from "../../rest/generated";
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
  type CatalogServiceType,
  type ListOutputFormat,
  describeEmptyLookup,
  describeOffsetPastEnd,
  formatCountOfTotal,
  formatWindow,
  isOffsetPastEnd,
  makeSortListParser,
  paginationHint,
  parseApmLimit,
  serviceIdentityFlags,
} from "./apm-utils";

type ServiceAlert = ApmServiceAlertsListResponse["alerts"][number];

// Field selectors match the API/JSON field names, except monitorId (the API
// nests it as monitor.id) and binding (resolvedServiceBinding rendered inline).
const AVAILABLE_FIELDS = [
  "id",
  "level",
  "status",
  "start",
  "end",
  "monitorId",
  "binding",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "id",
  "level",
  "status",
  "start",
  "end",
  "monitorId",
];

const SORT_FIELDS = [
  "start",
  "level",
  "status",
  "id",
  "monitor.id",
  "monitor.label",
] as const;

interface ListApmServiceAlertsFlags {
  serviceName: string;
  environment: string;
  serviceNamespace: string;
  serviceType?: CatalogServiceType;
  start?: string;
  end?: string;
  interval?: string;
  limit?: number;
  offset?: number;
  sort?: string;
  fields?: FieldName[];
  format?: ListOutputFormat;
  json?: boolean;
}

export interface ListApmServiceAlertsDeps {
  loadConfig?: typeof loadConfig;
  listApmServiceAlerts?: typeof listApmServiceAlerts;
}

/** Render the binding an alert was attributed to as `ns/service@env`. */
function formatBinding(alert: ServiceAlert): string {
  const binding = alert.resolvedServiceBinding;
  if (binding == null) return "-";
  const prefix = binding.serviceNamespace ? `${binding.serviceNamespace}/` : "";
  const type = binding.serviceType ? ` (${binding.serviceType})` : "";
  return `${prefix}${binding.serviceName}@${binding.environment}${type}`;
}

const col = createColumnHelper<ServiceAlert>();

const FIELD_COLUMNS = {
  id: col.accessor((row) => row.id, { header: "ID" }),
  level: col.accessor((row) => row.level, { header: "LEVEL" }),
  status: col.accessor((row) => row.status, { header: "STATUS" }),
  start: col.accessor((row) => row.start, { header: "START" }),
  end: col.accessor((row) => row.end ?? "active", { header: "END" }),
  monitorId: col.accessor((row) => row.monitor.id, { header: "MONITOR ID" }),
  binding: col.accessor((row) => formatBinding(row), { header: "BINDING" }),
} satisfies Record<FieldName, ColumnDef<ServiceAlert>>;

export async function serviceAlert(
  this: LocalContext,
  flags: ListApmServiceAlertsFlags,
  deps: ListApmServiceAlertsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listApmServiceAlerts: listApmServiceAlertsImpl = listApmServiceAlerts,
  } = deps;
  const { process, writer: _writer } = this;

  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();

    writer.info("Listing APM service alerts...");

    const { startTime, endTime } = resolveWindow(flags);

    const response = await listApmServiceAlertsImpl({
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

    const rows = response.alerts;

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
          ? describeOffsetPastEnd(response.meta, "alerts")
          : "No alerts visible to you were attributed to this service in the window. " +
              `${describeEmptyLookup(flags)} ` +
              "If `apm service-health list` reports active alerts for it, the difference can come from permissions or workspace scope: " +
              "health counts every active alert in the account, while this list checks one workspace and keeps only alerts on monitors you have permission to view.",
      );
      return;
    }

    writer.write(
      chalk.green(
        `Found ${formatCountOfTotal(rows.length, response.meta)} alert(s)`,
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

export const serviceAlertCommand = defineCommand({
  experimental: true,
  loader: async () => serviceAlert,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      ...serviceIdentityFlags,
      ...timeWindowFlags,
      limit: {
        kind: "parsed",
        parse: parseApmLimit,
        brief: "Maximum number of alerts to return (the server caps this)",
        optional: true,
      },
      offset: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Offset for pagination (skip this many results)",
        optional: true,
      },
      sort: {
        kind: "parsed",
        parse: makeSortListParser(SORT_FIELDS),
        brief: `Sort fields, comma-separated; prefix with - for descending, e.g. --sort=level,-start. Each of: ${SORT_FIELDS.join(", ")}`,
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
    brief: "List the alerts that fired on one APM service",
    fullDescription: [
      "List the alerts attributed to one exact service over the window, newest",
      "first. An alert is included when its monitor's service binding resolves to",
      "this service and the alert overlaps the window. Each row carries the",
      "monitor id only; use `monitor view` for the monitor itself.",
      "",
      "--service-name, --environment, and --service-namespace are required and",
      "match exactly. Copy them from `apm service-health list` or `apm service",
      "list`. A service with an empty namespace cannot be looked up here; use",
      "`alert list` to search alerts by monitor, label, level, or active state.",
      "--service-type defaults to Service; set it for databases and messaging",
      "systems.",
      "",
      "Lists alerts on monitors you have permission to view, in one workspace of",
      "the account. `apm service-health list` filters by neither: its activeAlertCount",
      "counts every alert still active at the window end, so it can be higher than",
      "the rows here. This list covers alerts that overlap the window, including",
      "ones that already ended, so it can also be longer. Without --sort the API",
      "orders newest first. --sort takes one field or several separated by commas,",
      "e.g. --sort=level,-start. Rows that tie on the sort can swap places between",
      "pages, so a page may repeat or skip an alert. If results shift while you",
      "page, end the sort with id, e.g. --sort=-start,id, so the order is fixed.",
      "The default window moves with the clock, so to page through a fixed set of",
      "alerts pass --start and --end.",
      "meta.totalCount is -1 when the exact total is too expensive to compute.",
      "",
      "--format csv prints the raw rows (one header line, then one line per",
      "alert) without status lines, and ignores --fields. The monitor and binding",
      "columns are JSON-encoded.",
      "",
      "The query window defaults to the last hour (filled server-side). Use",
      "--interval <duration> (e.g. 4h, 7d) for a relative window, or --start/--end",
      "(ISO 8601) for an absolute one.",
    ].join("\n"),
  },
});
