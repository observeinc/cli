import {
  ApmServiceType,
  type ApmTraceInvocation,
  type ApmTraceLevelInvocationGraphResponse,
  type ApmTraceServiceNode,
} from "../../rest/generated";

export function traceNode(
  overrides: Partial<ApmTraceServiceNode> & Pick<ApmTraceServiceNode, "id">,
): ApmTraceServiceNode {
  return {
    serviceName: "svc",
    environment: "eng",
    serviceNamespace: "apm-otel-demo",
    type: ApmServiceType.Service,
    language: null,
    invocationSpans: [],
    errorSpans: [],
    counts: 0,
    errors: 0,
    durationNanoseconds: "0",
    ...overrides,
  };
}

export function traceEdge(
  overrides: Partial<ApmTraceInvocation> &
    Pick<ApmTraceInvocation, "sourceId" | "targetId">,
): ApmTraceInvocation {
  return {
    counts: 1,
    errors: 0,
    durationNanoseconds: "0",
    ...overrides,
  };
}

// The 8-node trace 041fa893b220c67214f7f13895151da5 from o2, one root
// (load-generator) and a Database leaf.
export function otelDemoTrace(): ApmTraceLevelInvocationGraphResponse {
  return {
    truncated: false,
    warning: null,
    services: [
      traceNode({
        id: "currency",
        serviceName: "currency",
        errors: 0,
        durationNanoseconds: "575730",
      }),
      traceNode({
        id: "frontend-proxy",
        serviceName: "frontend-proxy",
        errors: 2,
        durationNanoseconds: "366133",
      }),
      traceNode({
        id: "product-catalog",
        serviceName: "product-catalog",
        errors: 1,
        durationNanoseconds: "110354",
      }),
      traceNode({
        id: "ph:postgresql",
        serviceName: "postgresql",
        type: ApmServiceType.Database,
        errors: 0,
        durationNanoseconds: "481266",
      }),
      traceNode({
        id: "load-generator",
        serviceName: "load-generator",
        errors: 1,
        durationNanoseconds: "214486036",
      }),
      traceNode({
        id: "frontend",
        serviceName: "frontend",
        errors: 4,
        durationNanoseconds: "2447513",
      }),
      traceNode({
        id: "cart",
        serviceName: "cart",
        errors: 0,
        durationNanoseconds: "431300",
      }),
      traceNode({
        id: "checkout",
        serviceName: "checkout",
        errors: 2,
        durationNanoseconds: "2152704",
      }),
    ],
    invocations: [
      traceEdge({
        sourceId: "frontend",
        targetId: "checkout",
        counts: 1,
        errors: 1,
        durationNanoseconds: "2152704",
      }),
      traceEdge({
        sourceId: "load-generator",
        targetId: "frontend-proxy",
        counts: 1,
        errors: 1,
        durationNanoseconds: "366133",
      }),
      traceEdge({
        sourceId: "checkout",
        targetId: "cart",
        durationNanoseconds: "431300",
      }),
      traceEdge({
        sourceId: "checkout",
        targetId: "product-catalog",
        counts: 2,
        errors: 1,
        durationNanoseconds: "110354",
      }),
      traceEdge({
        sourceId: "checkout",
        targetId: "currency",
        durationNanoseconds: "575730",
      }),
      traceEdge({
        sourceId: "product-catalog",
        targetId: "ph:postgresql",
        durationNanoseconds: "481266",
      }),
      traceEdge({
        sourceId: "frontend-proxy",
        targetId: "frontend",
        counts: 1,
        errors: 1,
        durationNanoseconds: "2447513",
      }),
    ],
  };
}
