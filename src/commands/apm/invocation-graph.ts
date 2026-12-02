import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { getApmInvocationGraph } from "../../rest/apm/get-apm-invocation-graph";
import type { ApmServiceInvocation } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import {
  formatTable,
  createColumnHelper,
  type ColumnDef,
} from "../../lib/formatters/table";
import { resolveWindow, timeWindowFlags } from "../../lib/time-window";
import {
  type OutputFormat,
  describeMode,
  describeNode,
  formatLatency,
  formatRate,
  formatWindow,
} from "./apm-utils";

// source/target/targetType are derived node descriptors (no single API field);
// the metric selectors match the API/JSON field names.
const AVAILABLE_FIELDS = [
  "source",
  "target",
  "targetType",
  "invocationRatePerSecond",
  "errorRatePerSecond",
  "durationP95Seconds",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [...AVAILABLE_FIELDS];

// Non-Service focal types. The server matches these exactly (case-sensitive)
// and rejects All, External, and unknown values; omit the flag for a Service.
const SERVICE_TYPES = ["Messaging", "Database", "ExternalCall"] as const;

type ServiceType = (typeof SERVICE_TYPES)[number];

interface GetApmInvocationGraphFlags {
  serviceName?: string;
  serviceType?: ServiceType;
  environment: string;
  serviceNamespace?: string;
  endpointName?: string;
  directNeighborsOnly?: boolean;
  start?: string;
  end?: string;
  interval?: string;
  fields?: FieldName[];
  format?: OutputFormat;
  json?: boolean;
}

export interface GetApmInvocationGraphDeps {
  loadConfig?: typeof loadConfig;
  getApmInvocationGraph?: typeof getApmInvocationGraph;
}

const col = createColumnHelper<ApmServiceInvocation>();

const FIELD_COLUMNS = {
  source: col.accessor((row) => describeNode(row.source), { header: "SOURCE" }),
  target: col.accessor((row) => describeNode(row.target), { header: "TARGET" }),
  targetType: col.accessor((row) => row.target.type ?? "-", {
    header: "TARGET TYPE",
  }),
  invocationRatePerSecond: col.accessor(
    (row) => row.metrics.invocationRatePerSecond,
    {
      header: "INV/S",
      format: formatRate,
    },
  ),
  errorRatePerSecond: col.accessor((row) => row.metrics.errorRatePerSecond, {
    header: "ERR/S",
    format: formatRate,
  }),
  durationP95Seconds: col.accessor((row) => row.metrics.durationP95Seconds, {
    header: "P95(S)",
    format: formatLatency,
  }),
} satisfies Record<FieldName, ColumnDef<ApmServiceInvocation>>;

export async function invocationGraph(
  this: LocalContext,
  flags: GetApmInvocationGraphFlags,
  deps: GetApmInvocationGraphDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getApmInvocationGraph: getApmInvocationGraphImpl = getApmInvocationGraph,
  } = deps;
  const { process, writer: _writer } = this;

  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json",
  });

  // Mode guards mirror the server's cross-field rules: --endpoint-name,
  // --direct-neighbors-only, and --service-type each need a focal
  // --service-name. --environment is required by the flag definition (the
  // graph is always single-environment). Validated up front so we never reach
  // the catch block for pure input errors.
  if (flags.endpointName && !flags.serviceName) {
    writer.error("--endpoint-name requires --service-name.");
    process.exitCode = 1;
    return;
  }
  if (flags.directNeighborsOnly && !flags.serviceName) {
    writer.error("--direct-neighbors-only requires --service-name.");
    process.exitCode = 1;
    return;
  }
  if (flags.serviceType && !flags.serviceName) {
    writer.error("--service-type requires --service-name.");
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    writer.info("Fetching APM invocation graph...");

    const { startTime, endTime } = resolveWindow(flags);

    const response = await getApmInvocationGraphImpl({
      config,
      serviceName: flags.serviceName,
      serviceType: flags.serviceType,
      environment: flags.environment,
      serviceNamespace: flags.serviceNamespace,
      endpointName: flags.endpointName,
      directNeighborsOnly: flags.directNeighborsOnly,
      startTime,
      endTime,
    });

    // Unlike the list commands, --json emits the full envelope: the graph has
    // two arrays (services + invocations) and no single primary array, and
    // consumers need both per-edge metrics and per-service redMetrics.
    if (format === "json") {
      writer.write(JSON.stringify(response, null, 2));
      return;
    }

    const { services, invocations } = response;
    writer.write(
      chalk.green(
        `${services.length} service(s), ${invocations.length} edge(s) — mode: ${describeMode(flags)}`,
      ) +
        chalk.dim(` — ${formatWindow(response.interval)}`) +
        "\n",
    );

    if (invocations.length === 0) {
      writer.warn("No invocations found for this scope.");
      return;
    }

    const fieldNames = flags.fields ?? DEFAULT_FIELDS;
    const columns = fieldNames.map((field) => FIELD_COLUMNS[field]);
    writer.write(formatTable(invocations, columns));
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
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

export const invocationGraphCommand = defineCommand({
  loader: async () => invocationGraph,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      serviceName: {
        kind: "parsed",
        parse: String,
        brief:
          "Center the graph on a named node (Service by default; use --service-type for Messaging, Database, or ExternalCall)",
        optional: true,
      },
      serviceType: {
        kind: "enum",
        values: SERVICE_TYPES,
        brief:
          "Type of the named node (requires --service-name). Omit for Service",
        optional: true,
      },
      environment: {
        kind: "parsed",
        parse: String,
        brief: "Exact deployment.environment.name (no prefix matching)",
        optional: false,
      },
      serviceNamespace: {
        kind: "parsed",
        parse: String,
        brief: "Scope by service.namespace",
        optional: true,
      },
      endpointName: {
        kind: "parsed",
        parse: String,
        brief:
          "Center on one endpoint of the service (requires --service-name)",
        optional: true,
      },
      directNeighborsOnly: {
        kind: "boolean",
        brief:
          "Return only the focal service and its direct neighbours (requires --service-name)",
        optional: true,
      },
      ...timeWindowFlags,
      fields: {
        kind: "parsed",
        parse: parseFields,
        brief: `Comma-separated list of fields: ${AVAILABLE_FIELDS.join(", ")}`,
        optional: true,
      },
      format: {
        kind: "enum",
        values: ["json"],
        brief: "Output format (json)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output as JSON (shorthand for --format=json)",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Get the APM service-to-service invocation graph",
    fullDescription: [
      "Return the service dependency graph for a window: services and the calls",
      "between them, each edge carrying request/error/latency metrics (rates are",
      "per second). The graph is always scoped to a single environment —",
      "--environment is required in every mode; there is no cross-environment",
      "graph. Three modes:",
      "",
      "  environment-wide  --environment only (optionally --service-namespace)",
      "  focal-service     --environment + --service-name (+ --direct-neighbors-only, optional --service-type)",
      "  focal-endpoint    --environment + --service-name + --endpoint-name (+ optional --service-type)",
      "",
      "--service-type requires --service-name; omit it to center on a Service.",
      "Pass Messaging, Database, or ExternalCall to center on that type of the",
      "same name (values are case-sensitive). A name that exists only as another",
      "type returns empty arrays.",
      "",
      "The graph is returned in a single response (not paginated). The query window",
      "defaults to the last hour (filled server-side); use --interval <duration>",
      "(e.g. 4h, 7d) for a relative window, or --start/--end (ISO 8601) for an",
      "absolute one.",
    ].join("\n"),
  },
});
