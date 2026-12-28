import type {
  ApmTraceLevelInvocationGraphResponse,
  ApmTraceServiceNode,
} from "../../rest/generated";

export interface TraceLevelGraphRow {
  /** Caller node. Null on a root row, which has no incoming edge. */
  source: string | null;
  /**
   * Response-local node keys (`n1`, `n2`, ...), numbered in the order the nodes
   * appear in the response. Two nodes with the same label have different keys.
   * They are not span ids.
   */
  sourceKey: string | null;
  target: string;
  targetKey: string;
  targetType: string | null;
  /** Edge `counts`. Null on a root row. */
  requests: number | null;
  /** Target node `errors`, which includes internal error spans. */
  errors: number;
  /** Target node duration in milliseconds. */
  durationMs: number;
}

function describeTraceNode(node: ApmTraceServiceNode) {
  const namespace = node.serviceNamespace ? `${node.serviceNamespace}/` : "";
  return `${namespace}${node.serviceName}@${node.environment}`;
}

// `durationNanoseconds` is a string on the wire. Sub-millisecond values are
// common, so keep three decimals.
function nanosecondsToMilliseconds(nanoseconds: string) {
  return Math.round(Number(nanoseconds) / 1_000) / 1_000;
}

/**
 * One row per edge, plus one row per node with no incoming edge so every node
 * appears. Sorted by duration, descending.
 */
export function buildTraceLevelGraphRows(
  response: Pick<
    ApmTraceLevelInvocationGraphResponse,
    "services" | "invocations"
  >,
) {
  const nodesById = new Map(response.services.map((node) => [node.id, node]));
  const keysById = new Map(
    response.services.map((node, index) => [node.id, `n${index + 1}`]),
  );
  // A node is a root unless an edge row was actually emitted into it, so an
  // edge with an unknown endpoint never hides its target.
  const targetIds = new Set<string>();
  const rows: TraceLevelGraphRow[] = [];

  for (const edge of response.invocations) {
    const source = nodesById.get(edge.sourceId);
    const target = nodesById.get(edge.targetId);
    if (source && target) {
      targetIds.add(target.id);
      rows.push({
        source: describeTraceNode(source),
        sourceKey: keysById.get(source.id) ?? null,
        target: describeTraceNode(target),
        targetKey: keysById.get(target.id) ?? "",
        targetType: target.type,
        requests: edge.counts,
        errors: target.errors,
        durationMs: nanosecondsToMilliseconds(target.durationNanoseconds),
      });
    }
  }

  for (const node of response.services) {
    if (!targetIds.has(node.id)) {
      rows.push({
        source: null,
        sourceKey: null,
        target: describeTraceNode(node),
        targetKey: keysById.get(node.id) ?? "",
        targetType: node.type,
        requests: null,
        errors: node.errors,
        durationMs: nanosecondsToMilliseconds(node.durationNanoseconds),
      });
    }
  }

  return rows.sort((left, right) => right.durationMs - left.durationMs);
}
