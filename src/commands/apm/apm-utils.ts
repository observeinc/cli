import type {
  ApmInterval,
  ApmInvocationParticipant,
  ApmMeta,
} from "../../rest/generated";

/** Machine-readable output format for the read-only apm commands. */
export type OutputFormat = "json";

/** Output formats for the apm list commands that also support `--format csv`. */
export type ListOutputFormat = "json" | "csv";

/**
 * Service types the service-monitoring APIs accept. Unlike the invocation
 * graph, there are no external-call rows.
 */
export const CATALOG_SERVICE_TYPES = [
  "Service",
  "Database",
  "Messaging",
] as const;

export type CatalogServiceType = (typeof CATALOG_SERVICE_TYPES)[number];

const MAX_APM_LIMIT = 100000;
const MIN_APM_LIMIT = 1;

/**
 * `--limit` bounds. The server clamps over-large values (and further to 100
 * under --expand) rather than erroring, so this only guards obviously-invalid
 * input; the effective page size is read back from `meta.limit`.
 */
export function parseApmLimit(value: string): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num < MIN_APM_LIMIT || num > MAX_APM_LIMIT) {
    throw new Error(
      `--limit must be an integer between ${MIN_APM_LIMIT} and ${MAX_APM_LIMIT}.`,
    );
  }
  return num;
}

/** Format a nullable per-second rate for table/human output. */
export function formatRate(value: number | null | undefined): string {
  return value == null ? "-" : value.toFixed(2);
}

/** Format a nullable latency (seconds) for table/human output. */
export function formatLatency(value: number | null | undefined): string {
  return value == null ? "-" : value.toFixed(3);
}

/** Render an invocation-graph participant as `ns/service@env (endpoint)`. */
export function describeNode(node: ApmInvocationParticipant): string {
  const prefix = node.serviceNamespace ? `${node.serviceNamespace}/` : "";
  const suffix = node.endpointName ? ` (${node.endpointName})` : "";
  return `${prefix}${node.serviceName}@${node.environment}${suffix}`;
}

/**
 * Describe which invocation-graph mode a set of flags selects. The graph is
 * always scoped to a single environment, so a request with no `serviceName` is
 * the environment-wide map (there is no cross-environment mode).
 */
export function describeMode(flags: {
  serviceName?: string;
  endpointName?: string;
  directNeighborsOnly?: boolean;
  environment?: string;
}): string {
  if (flags.endpointName) return "focal-endpoint";
  if (flags.serviceName) {
    return flags.directNeighborsOnly
      ? "focal-service (1-hop)"
      : "focal-service";
  }
  return `environment-wide (${flags.environment})`;
}

/**
 * A "more results" hint for the paginated list commands, based on the server's
 * effective page size (`meta.limit`, which reflects any server-side clamping),
 * not the requested limit. `meta.totalCount` is `-1` when unknown, in which
 * case a full page is still treated as "more may be available".
 */
export function paginationHint(meta: ApmMeta, returned: number): string | null {
  const { limit, offset, totalCount } = meta;
  if (returned === limit && (totalCount < 0 || offset + limit < totalCount)) {
    return `More results may be available. Use --offset ${offset + limit} to see the next page.`;
  }
  return null;
}

/**
 * Render a service namespace for the table. The API types it as nullable, but
 * today it sends an empty string for a service with no namespace, so both show
 * as `-`.
 */
export function formatNamespace(value: string | null | undefined): string {
  return value == null || value === "" ? "-" : value;
}

/**
 * The returned count, with the server's total when it is known:
 * `3 of 1150`, or just `3` when `meta.totalCount` is `-1`.
 */
export function formatCountOfTotal(returned: number, meta: ApmMeta): string {
  return meta.totalCount >= 0
    ? `${returned} of ${meta.totalCount}`
    : String(returned);
}

/**
 * Whether an empty page came from `--offset` skipping past the last row, as
 * opposed to filters that matched nothing. An unknown total (`-1`) with a
 * positive offset counts as past the end.
 */
export function isOffsetPastEnd(meta: ApmMeta): boolean {
  return meta.offset > 0 && meta.totalCount !== 0;
}

/** Explain an empty page caused by an offset past the last row. */
export function describeOffsetPastEnd(meta: ApmMeta, noun: string): string {
  const total =
    meta.totalCount > 0 ? ` (${meta.totalCount} ${noun} matched)` : "";
  return `Offset ${meta.offset} is past the end of the results${total}. Use a smaller --offset.`;
}

/** Render a resolved query window for human output. */
export function formatWindow(interval: ApmInterval): string {
  return `window ${interval.startTime} → ${interval.endTime}`;
}
