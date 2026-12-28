import { describe, expect, test } from "bun:test";
import { buildTraceLevelGraphRows } from "./trace-level-graph-rows";
import {
  otelDemoTrace,
  traceEdge,
  traceNode,
} from "./trace-level-graph.fixture";

describe("buildTraceLevelGraphRows", () => {
  test("one row per edge plus one per root, sorted by duration descending", () => {
    const rows = buildTraceLevelGraphRows(otelDemoTrace());

    expect(rows.map((row) => [row.source, row.target])).toEqual([
      [null, "apm-otel-demo/load-generator@eng"],
      ["apm-otel-demo/frontend-proxy@eng", "apm-otel-demo/frontend@eng"],
      ["apm-otel-demo/frontend@eng", "apm-otel-demo/checkout@eng"],
      ["apm-otel-demo/checkout@eng", "apm-otel-demo/currency@eng"],
      ["apm-otel-demo/product-catalog@eng", "apm-otel-demo/postgresql@eng"],
      ["apm-otel-demo/checkout@eng", "apm-otel-demo/cart@eng"],
      ["apm-otel-demo/load-generator@eng", "apm-otel-demo/frontend-proxy@eng"],
      ["apm-otel-demo/checkout@eng", "apm-otel-demo/product-catalog@eng"],
    ]);
  });

  test("REQUESTS is the edge count, ERRORS and DURATION come from the target node", () => {
    const rows = buildTraceLevelGraphRows(otelDemoTrace());
    const frontendToCheckout = rows.find(
      (row) => row.target === "apm-otel-demo/checkout@eng",
    );

    // The edge reports 1 error and the checkout node reports 2.
    expect(frontendToCheckout).toMatchObject({
      requests: 1,
      errors: 2,
      durationMs: 2.153,
    });

    const checkoutToCatalog = rows.find(
      (row) => row.target === "apm-otel-demo/product-catalog@eng",
    );
    expect(checkoutToCatalog).toMatchObject({
      requests: 2,
      errors: 1,
      durationMs: 0.11,
    });
  });

  test("a root row has no source or requests and uses its own node errors", () => {
    const [root] = buildTraceLevelGraphRows(otelDemoTrace());

    expect(root).toEqual({
      source: null,
      sourceKey: null,
      target: "apm-otel-demo/load-generator@eng",
      targetKey: "n5",
      targetType: "Service",
      requests: null,
      errors: 1,
      durationMs: 214.486,
    });
  });

  test("a node with two incoming edges repeats its errors and duration on both rows", () => {
    const rows = buildTraceLevelGraphRows({
      services: [
        traceNode({ id: "a", serviceName: "a" }),
        traceNode({ id: "b", serviceName: "b" }),
        traceNode({
          id: "consumer",
          serviceName: "consumer",
          errors: 3,
          durationNanoseconds: "5000000",
        }),
      ],
      invocations: [
        traceEdge({ sourceId: "a", targetId: "consumer", counts: 2 }),
        traceEdge({ sourceId: "b", targetId: "consumer", counts: 4 }),
      ],
    });

    const consumerRows = rows.filter(
      (row) => row.target === "apm-otel-demo/consumer@eng",
    );
    expect(consumerRows.map((row) => row.requests)).toEqual([2, 4]);
    for (const row of consumerRows) {
      expect(row).toMatchObject({ errors: 3, durationMs: 5 });
    }
  });

  test("several roots each get a row", () => {
    const rows = buildTraceLevelGraphRows({
      services: [
        traceNode({ id: "a", serviceName: "a" }),
        traceNode({ id: "b", serviceName: "b" }),
      ],
      invocations: [],
    });

    expect(rows.map((row) => row.source)).toEqual([null, null]);
  });

  test("an edge from an unknown node does not hide its target", () => {
    const rows = buildTraceLevelGraphRows({
      services: [traceNode({ id: "b", serviceName: "b", errors: 2 })],
      invocations: [traceEdge({ sourceId: "missing", targetId: "b" })],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: null,
      target: "apm-otel-demo/b@eng",
      errors: 2,
    });
  });

  test("an edge to an unknown node is skipped and its source stays a root", () => {
    const rows = buildTraceLevelGraphRows({
      services: [traceNode({ id: "a", serviceName: "a" })],
      invocations: [traceEdge({ sourceId: "a", targetId: "missing" })],
    });

    expect(rows.map((row) => [row.source, row.target])).toEqual([
      [null, "apm-otel-demo/a@eng"],
    ]);
  });

  test("a namespace-less node has no prefix", () => {
    const [row] = buildTraceLevelGraphRows({
      services: [
        traceNode({ id: "a", serviceName: "a", serviceNamespace: null }),
      ],
      invocations: [],
    });

    expect(row?.target).toBe("a@eng");
  });

  test("nodes with the same label get different keys, so swapped edges give different rows", () => {
    const services = [
      traceNode({ id: "first", serviceName: "kafka" }),
      traceNode({ id: "second", serviceName: "kafka" }),
      traceNode({ id: "worker", serviceName: "worker" }),
      traceNode({ id: "store", serviceName: "store" }),
    ];
    const rowsFor = (workerSource: string, storeSource: string) =>
      buildTraceLevelGraphRows({
        services,
        invocations: [
          traceEdge({ sourceId: workerSource, targetId: "worker" }),
          traceEdge({ sourceId: storeSource, targetId: "store" }),
        ],
      })
        .filter((row) => row.source != null)
        .map((row) => [row.sourceKey, row.target]);

    const keysFirstThenSecond = rowsFor("first", "second");
    expect(keysFirstThenSecond).toContainEqual([
      "n1",
      "apm-otel-demo/worker@eng",
    ]);
    expect(keysFirstThenSecond).toContainEqual([
      "n2",
      "apm-otel-demo/store@eng",
    ]);
    const keysSecondThenFirst = rowsFor("second", "first");
    expect(keysSecondThenFirst).toContainEqual([
      "n2",
      "apm-otel-demo/worker@eng",
    ]);
    expect(keysSecondThenFirst).toContainEqual([
      "n1",
      "apm-otel-demo/store@eng",
    ]);
  });

  test("a node keeps one key across the rows it appears in", () => {
    const rows = buildTraceLevelGraphRows(otelDemoTrace());
    const keysByLabel = new Map<string, Set<string | null>>();
    for (const row of rows) {
      const keys = keysByLabel.get(row.target) ?? new Set();
      keys.add(row.targetKey);
      keysByLabel.set(row.target, keys);
    }
    for (const row of rows) {
      if (row.source != null) {
        expect(keysByLabel.get(row.source)?.has(row.sourceKey)).toBe(true);
      }
    }
  });
});
