import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { listApmServiceMonitors } from "../../rest/apm/list-apm-service-monitors";
import type { ApmServiceMonitorsListResponse } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { renderAsCSV } from "../../lib/formatters/csv";
import { muteStatusWriter } from "../../lib/writer";
import { makeFieldListParser, parseNonNegativeInt } from "../../lib/parsers";
import {
  formatTable,
  createColumnHelper,
  type ColumnDef,
} from "../../lib/formatters/table";
import {
  type CatalogServiceType,
  type ListOutputFormat,
  describeEmptyLookup,
  describeOffsetPastEnd,
  formatCountOfTotal,
  isOffsetPastEnd,
  makeSortListParser,
  paginationHint,
  parseApmLimit,
  serviceIdentityFlags,
} from "./apm-utils";

type ServiceMonitor = ApmServiceMonitorsListResponse["monitors"][number];

// Field selectors match the API/JSON field names.
const AVAILABLE_FIELDS = [
  "id",
  "name",
  "ruleKind",
  "health",
  "alertState",
  "muteState",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [...AVAILABLE_FIELDS];

// The API sorts on the monitor id or its name (exposed as label).
const SORT_FIELDS = ["id", "label"] as const;

interface ListApmServiceMonitorsFlags {
  serviceName: string;
  environment: string;
  serviceNamespace: string;
  serviceType?: CatalogServiceType;
  limit?: number;
  offset?: number;
  sort?: string;
  fields?: FieldName[];
  format?: ListOutputFormat;
  json?: boolean;
}

export interface ListApmServiceMonitorsDeps {
  loadConfig?: typeof loadConfig;
  listApmServiceMonitors?: typeof listApmServiceMonitors;
}

const col = createColumnHelper<ServiceMonitor>();

const FIELD_COLUMNS = {
  id: col.accessor((row) => row.id, { header: "ID" }),
  name: col.accessor((row) => row.name, { header: "NAME" }),
  ruleKind: col.accessor((row) => row.ruleKind, { header: "RULE KIND" }),
  health: col.accessor((row) => row.health, { header: "HEALTH" }),
  alertState: col.accessor((row) => row.alertState, {
    header: "ALERT STATE",
  }),
  muteState: col.accessor((row) => row.muteState, { header: "MUTE STATE" }),
} satisfies Record<FieldName, ColumnDef<ServiceMonitor>>;

// Monitors bound with an unset service name or type All match every lookup, so a
// default-type lookup for a Database returns a plausible but wrong list.
const TYPE_DEFAULTED_NOTE =
  "Type defaulted to Service. For a database or messaging system, pass " +
  "--service-type Database or Messaging (copy the TYPE column from `apm service-health list`).";

export async function serviceMonitor(
  this: LocalContext,
  flags: ListApmServiceMonitorsFlags,
  deps: ListApmServiceMonitorsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listApmServiceMonitors: listApmServiceMonitorsImpl = listApmServiceMonitors,
  } = deps;
  const { process, writer: _writer } = this;

  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();

    writer.info("Listing APM service monitors...");

    const response = await listApmServiceMonitorsImpl({
      config,
      serviceName: flags.serviceName,
      environment: flags.environment,
      serviceNamespace: flags.serviceNamespace,
      serviceType: flags.serviceType,
      limit: flags.limit,
      offset: flags.offset,
      orderBy: flags.sort,
    });

    const rows = response.monitors;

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
          ? describeOffsetPastEnd(response.meta, "monitors")
          : "No monitors visible to you are bound to this service. " +
              `${describeEmptyLookup(flags)} ` +
              "This alone does not mean " +
              "the service is Unmonitored: `apm service-health list` reporting 0 monitors confirms that, " +
              "and more than 0 means the likely cause is permissions: health counts every bound monitor, " +
              "while this list keeps only monitors you have permission to view.",
      );
      return;
    }

    writer.write(
      chalk.green(
        `Found ${formatCountOfTotal(rows.length, response.meta)} monitor(s)`,
      ) + "\n",
    );

    if (flags.serviceType === undefined) {
      writer.info(TYPE_DEFAULTED_NOTE);
    }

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

export const serviceMonitorCommand = defineCommand({
  experimental: true,
  loader: async () => serviceMonitor,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      ...serviceIdentityFlags,
      limit: {
        kind: "parsed",
        parse: parseApmLimit,
        brief: "Maximum number of monitors to return (the server caps this)",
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
        brief: `Sort fields, comma-separated; prefix with - for descending, e.g. --sort=label,-id. Each of: ${SORT_FIELDS.join(", ")}`,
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
    brief: "List the monitors bound to one APM service",
    fullDescription: [
      "List the monitors whose service binding covers one exact service. Each row",
      "is a monitor summary: id, name, rule kind, health, alert state, and mute",
      "state. A monitor is included when its binding names the exact values, or",
      "is a wildcard that leaves the service name, environment, or namespace",
      "unset. Rows do not say which of the two matched. Use `monitor view` for a",
      "monitor's full definition.",
      "",
      "--service-name, --environment, and --service-namespace are required and",
      "match exactly. Copy them from `apm service-health list` or `apm service",
      "list`. A service with an empty namespace cannot be looked up here; use",
      "`monitor list` to find monitors by name. --service-type defaults to Service;",
      "set it for databases and messaging systems.",
      "",
      "Lists only monitors you have permission to view. `apm service-health list`",
      "counts every bound monitor, so an empty result means Unmonitored only when",
      "its monitorCount is 0.",
      "",
      "A lookup without --service-type means Service, and monitors bound to any",
      "service name or type also match, so a database looked up without its type",
      "returns a different list than with it. A note after the header says so.",
      "",
      "--sort takes one field or several separated by commas (id, label). The",
      "API always ends the order with id, so paging is stable.",
      "",
      "--format csv prints the raw rows (one header line, then one line per",
      "monitor) without status lines, and ignores --fields.",
    ].join("\n"),
  },
});
