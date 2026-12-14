import { describe, expect, test } from "bun:test";
import type {
  ApmInterval,
  ApmInvocationParticipant,
  ApmMeta,
} from "../../rest/generated";
import {
  describeMode,
  describeNode,
  formatLatency,
  formatRate,
  formatWindow,
  makeSortListParser,
  paginationHint,
  parseApmLimit,
} from "./apm-utils";

describe("parseApmLimit", () => {
  test("accepts integers in range", () => {
    expect(parseApmLimit("1")).toBe(1);
    expect(parseApmLimit("100000")).toBe(100000);
  });
  test("rejects out-of-range, non-integer, non-numeric", () => {
    expect(() => parseApmLimit("0")).toThrow("between");
    expect(() => parseApmLimit("100001")).toThrow("between");
    expect(() => parseApmLimit("1.5")).toThrow("between");
    expect(() => parseApmLimit("x")).toThrow("between");
  });
});

describe("makeSortListParser", () => {
  const parseSort = makeSortListParser(["start", "level", "id"]);

  test("passes one field or a comma list through, with or without -", () => {
    expect(parseSort("level")).toBe("level");
    expect(parseSort("-level")).toBe("-level");
    expect(parseSort("level,-start")).toBe("level,-start");
    expect(parseSort("-level,start,-id")).toBe("-level,start,-id");
  });

  test("trims spaces around each field", () => {
    expect(parseSort("level, -start")).toBe("level,-start");
  });

  test("rejects an unknown or empty field and lists the options", () => {
    expect(() => parseSort("lable")).toThrow(/start, level, id/);
    expect(() => parseSort("level,nope")).toThrow(/"nope"/);
    expect(() => parseSort("level,,id")).toThrow(/Invalid sort field: ""/);
    expect(() => parseSort("level,")).toThrow(/Invalid sort field/);
    expect(() => parseSort("--level")).toThrow(/Invalid sort field/);
  });

  test("rejects a field named twice, whatever its direction", () => {
    expect(() => parseSort("level,level")).toThrow(
      'Sort field "level" appears more than once',
    );
    expect(() => parseSort("start,-start")).toThrow(/more than once/);
  });
});

describe("formatRate / formatLatency", () => {
  test("nullish renders as -", () => {
    expect(formatRate(null)).toBe("-");
    expect(formatRate(undefined)).toBe("-");
    expect(formatLatency(null)).toBe("-");
  });
  test("numbers render at fixed precision", () => {
    expect(formatRate(12.5)).toBe("12.50");
    expect(formatLatency(0.5)).toBe("0.500");
  });
});

describe("describeNode", () => {
  const base: ApmInvocationParticipant = {
    serviceName: "checkout",
    environment: "prod",
    serviceNamespace: null,
    type: null,
    language: null,
  };
  test("bare service@env", () => {
    expect(describeNode(base)).toBe("checkout@prod");
  });
  test("namespace prefix and endpoint suffix", () => {
    expect(
      describeNode({
        ...base,
        serviceNamespace: "shop",
        endpointName: "GET /cart",
      }),
    ).toBe("shop/checkout@prod (GET /cart)");
  });
});

describe("describeMode", () => {
  test("focal modes", () => {
    expect(describeMode({ serviceName: "s", environment: "eng" })).toBe(
      "focal-service",
    );
    expect(
      describeMode({
        serviceName: "s",
        environment: "eng",
        directNeighborsOnly: true,
      }),
    ).toBe("focal-service (1-hop)");
    expect(
      describeMode({
        serviceName: "s",
        environment: "eng",
        endpointName: "GET /x",
      }),
    ).toBe("focal-endpoint");
  });
  test("environment-wide mode reflects the scope", () => {
    expect(describeMode({ environment: "eng" })).toBe("environment-wide (eng)");
  });
});

describe("paginationHint", () => {
  const meta = (over: Partial<ApmMeta>): ApmMeta => ({
    totalCount: -1,
    limit: 2,
    offset: 0,
    ...over,
  });
  test("full page with unknown total → hint", () => {
    expect(paginationHint(meta({ totalCount: -1 }), 2)).toContain("--offset 2");
  });
  test("full page with a known remaining total → hint", () => {
    expect(paginationHint(meta({ totalCount: 10 }), 2)).toContain("--offset 2");
  });
  test("partial page → no hint", () => {
    expect(paginationHint(meta({}), 1)).toBeNull();
  });
  test("full page but total exhausted → no hint", () => {
    expect(paginationHint(meta({ totalCount: 2 }), 2)).toBeNull();
  });
});

describe("formatWindow", () => {
  test("renders the resolved interval", () => {
    const interval: ApmInterval = {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    };
    expect(formatWindow(interval)).toBe(
      "window 2026-07-03T00:00:00.000Z → 2026-07-03T01:00:00.000Z",
    );
  });
});
