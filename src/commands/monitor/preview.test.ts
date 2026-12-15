import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
import { ResponseError } from "../../rest/generated/runtime";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { parseSource, preview } from "./preview";

suppressAnsiColor();

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const RESPONSE = {
  alerts: [
    {
      startTime: "2026-12-01T00:00:00Z",
      endTime: "2026-12-01T01:00:00Z",
      level: "Error",
      groupingHash: "h",
      capturedValues: [
        { types: [], column: { columnPath: { name: "pod" } }, value: "web-1" },
      ],
      isActive: false,
    },
  ],
  warnings: [
    { code: "PartialConstituentHistory", message: "edited", monitors: [] },
  ],
  alertSchema: { columns: [] },
  stabilityBookmarkTime: null,
  groupings: null,
  evaluationIntervalSeconds: 300,
  evalWindow: {
    startTime: "2026-11-30T00:00:00Z",
    endTime: "2026-12-01T00:00:00Z",
  },
  constituentSources: null,
  meta: { totalCount: 1 },
};

const previewFn = mock(
  (_p: Record<string, unknown>): Promise<unknown> => Promise.resolve(RESPONSE),
);
const DEFAULT_FILE = JSON.stringify({
  ruleKind: "Count",
  lookbackSeconds: 300,
  inputQuery: { stages: [] },
  rules: [],
});
let file = DEFAULT_FILE;
const deps = {
  loadConfig: () => config,
  previewMonitor: previewFn,
  readFile: () => file,
} as unknown as Parameters<typeof preview>[1];

describe("monitor preview", () => {
  beforeEach(() => {
    previewFn.mockClear();
    file = DEFAULT_FILE;
  });

  test("sends the file with a filled-in name and the window flags", async () => {
    const { context, stdout } = createMockContext();
    await preview.call(
      context,
      {
        file: "m.json",
        start: "2026-11-30T00:00:00Z",
        end: "2026-12-01T00:00:00Z",
        source: undefined,
      },
      deps,
    );
    const call = previewFn.mock.calls[0]![0] as {
      monitorCreateRequest: Record<string, unknown>;
      startTime: string;
    };
    expect(call.monitorCreateRequest).toMatchObject({
      name: "preview",
      ruleKind: "Count",
    });
    expect(call.startTime).toBe("2026-11-30T00:00:00Z");
    const out = stdout.join("");
    expect(out).toContain("1 alert(s)");
    expect(out).toContain("pod=web-1");
    expect(out).toContain("PartialConstituentHistory");
  });

  test("keeps the name the file has", async () => {
    file = JSON.stringify({ name: "mine", ruleKind: "Count" });
    const { context } = createMockContext();
    await preview.call(context, { file: "m.json" }, deps);
    const call = previewFn.mock.calls[0]![0] as {
      monitorCreateRequest: { name: string };
    };
    expect(call.monitorCreateRequest.name).toBe("mine");
  });

  test("a null or empty name in the file gets the placeholder", async () => {
    for (const name of [null, ""]) {
      previewFn.mockClear();
      file = JSON.stringify({ name, ruleKind: "Count" });
      const { context } = createMockContext();
      await preview.call(context, { file: "m.json" }, deps);
      const call = previewFn.mock.calls[0]![0] as {
        monitorCreateRequest: { name: string };
      };
      expect(call.monitorCreateRequest.name).toBe("preview");
    }
  });

  test("a file that is not a JSON object is refused", async () => {
    for (const content of ["null", "[]", "5"]) {
      previewFn.mockClear();
      file = content;
      const { context, stderr, getExitCode } = createMockContext();
      await preview.call(context, { file: "m.json" }, deps);
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain("JSON object");
      expect(previewFn).not.toHaveBeenCalled();
    }
  });

  test("--active-at and --source reach the API call", async () => {
    const { context } = createMockContext();
    await preview.call(
      context,
      {
        file: "m.json",
        activeAt: "2026-12-01T00:00:00Z",
        source: "Recorded" as never,
      },
      deps,
    );
    const call = previewFn.mock.calls[0]![0] as Record<string, unknown>;
    expect(call.activeAt).toBe("2026-12-01T00:00:00Z");
    expect(call.source).toBe("Recorded");
  });

  test("--format csv prints the alerts as CSV", async () => {
    const { context, stdout } = createMockContext();
    await preview.call(context, { file: "m.json", format: "csv" }, deps);
    const out = stdout.join("");
    expect(out).toContain("groupingHash");
    expect(out).not.toContain("alert(s)");
  });

  test("an invalid --source is rejected", () => {
    expect(() => parseSource("Bogus")).toThrow("Invalid source");
  });

  test("--json prints the response as received", async () => {
    const { context, stdout } = createMockContext();
    await preview.call(context, { file: "m.json", json: true }, deps);
    expect(JSON.parse(stdout.join(""))).toEqual(RESPONSE);
  });

  test("a legacy-shaped file is refused without calling the API", async () => {
    file = JSON.stringify({ name: "x", ruleKind: "Count", definition: {} });
    const { context, stderr, getExitCode } = createMockContext();
    await preview.call(context, { file: "m.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("versioned");
    expect(previewFn).not.toHaveBeenCalled();
  });

  test("--active-at with --start or --end is refused", async () => {
    for (const extra of [{ start: "x" }, { end: "x" }]) {
      previewFn.mockClear();
      const { context, stderr, getExitCode } = createMockContext();
      await preview.call(
        context,
        { file: "m.json", activeAt: "2026-12-01T00:00:00Z", ...extra },
        deps,
      );
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain("--active-at");
      expect(previewFn).not.toHaveBeenCalled();
    }
  });

  test("an empty result explains what it does not mean", async () => {
    file = JSON.stringify({ ruleKind: "Count" });
    previewFn.mockImplementationOnce(() =>
      Promise.resolve({ ...RESPONSE, alerts: [], warnings: [] }),
    );
    const { context, stdout } = createMockContext();
    await preview.call(context, { file: "m.json" }, deps);
    expect(stdout.join("")).toContain("0 alert(s)");
    expect(stdout.join("")).toContain("input dataset");
  });

  test("a closed gate prints the not-enabled message", async () => {
    file = JSON.stringify({ ruleKind: "Count" });
    previewFn.mockImplementationOnce(() =>
      Promise.reject(
        new ResponseError(
          new Response(
            JSON.stringify({
              type: "feature_not_enabled",
              message: "this feature is currently not accessible",
            }),
            { status: 403 },
          ),
        ),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await preview.call(context, { file: "m.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("a 422 shows the server message", async () => {
    file = JSON.stringify({ ruleKind: "Count" });
    previewFn.mockImplementationOnce(() =>
      Promise.reject(
        new ResponseError(
          new Response('{"type":"invalid","message":"bad token foo"}', {
            status: 422,
          }),
        ),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await preview.call(context, { file: "m.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("bad token foo");
  });
});
