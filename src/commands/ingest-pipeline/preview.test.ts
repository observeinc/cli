import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  PipelineColumn,
  PipelineColumnType,
  type PipelinePreviewOutput,
  type PipelinePreviewResponse,
} from "../../rest/generated";
import { parseExactJson } from "../../rest/ingest-pipeline/exact-json";
import type { previewPipeline } from "../../rest/ingest-pipeline/preview-pipeline";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { preview } from "./preview";
import { apiError, loadConfigStub } from "./test-fixtures";

suppressAnsiColor();

const { Timestamp, ObservedTimestamp, Body, Attributes } = PipelineColumn;

function outputStub(columns: Record<string, unknown>) {
  return columns as unknown as PipelinePreviewOutput;
}

function response(
  overrides: Partial<PipelinePreviewResponse> = {},
): PipelinePreviewResponse {
  return {
    errors: [],
    outputSchema: [
      { column: Timestamp, key: null, type: PipelineColumnType.Timestamp },
      {
        column: ObservedTimestamp,
        key: null,
        type: PipelineColumnType.Timestamp,
      },
      { column: Body, key: null, type: PipelineColumnType.String },
      { column: Attributes, key: "ratio", type: PipelineColumnType.Float64 },
      { column: Attributes, key: "user", type: PipelineColumnType.Object },
    ],
    rows: [
      {
        input: { body: "raw text" },
        output: outputStub({
          timestamp: "2026-10-01T00:00:00Z",
          observed_timestamp: "2026-10-01T00:00:01Z",
          body: "hello",
          attributes: {
            ratio: parseExactJson("1.500000000000000e+00"),
            user: { name: "ada" },
          },
        }),
        errors: [],
      },
    ],
    meta: { totalCount: 1, sampledFrom: 4300, truncated: false },
    ...overrides,
  };
}

const EMPTY = {
  outputSchema: [],
  rows: [],
  meta: { totalCount: 0, sampledFrom: 0, truncated: false },
};

const FAILED = response({
  ...EMPTY,
  errors: [
    {
      type: "invalid_stages",
      message: "2 problems in stages",
      details: [
        { stage: 0, field: "a", pointer: "/0/map", message: "bad path" },
        { stage: null, field: null, pointer: null, message: "no validFrom" },
      ],
    },
    { type: "input_schema_type_mismatch", message: "wrong input type" },
  ],
});

const previewFn = mock<typeof previewPipeline>();
const stages = [{ kind: "Filter" }];
const BASE_FLAGS = { file: "stages.json", sourceDatasetId: "41000001" };

async function runPreview(flags: Parameters<typeof preview>[0] = BASE_FLAGS) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await preview.call(context, flags, {
    loadConfig: loadConfigStub,
    previewPipeline: previewFn,
    readFile: () => JSON.stringify(stages),
  });
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline preview", () => {
  beforeEach(() => {
    previewFn.mockReset();
    previewFn.mockResolvedValue(response());
  });

  test("shows each row with its output values and the sample size", async () => {
    const { stdout, stderr, exitCode } = await runPreview();
    expect(stdout).toContain("1 row(s) from about 4300 log(s)");
    expect(stdout).toContain(
      [
        "Row 1",
        "  timestamp           2026-10-01T00:00:00Z",
        "  observed_timestamp  2026-10-01T00:00:01Z",
        "  body                hello",
        "  attributes.ratio    1.5",
        '  attributes.user     {"name":"ada"}',
      ].join("\n"),
    );
    expect(stderr).toBe("");
    expect(exitCode).toBeUndefined();
  });

  test("sends stages from the file and a source dataset", async () => {
    await runPreview();
    expect(previewFn.mock.calls[0]![0]).toMatchObject({
      body: {
        stages,
        specVersion: undefined,
        sourceDataset: { id: "41000001" },
        binding: undefined,
        predicate: undefined,
        sampleSize: undefined,
      },
      startTime: undefined,
      endTime: undefined,
    });
  });

  test("sends a version, a binding, values, a window and a sample size", async () => {
    await runPreview({
      versionId: "41200007",
      bindingId: "41300001",
      field: "service",
      value: ["api", "a,b"],
      start: "2026-10-01T02:00:00+02:00",
      end: "2026-10-01T01:00:00Z",
      sampleSize: 5,
    });
    expect(previewFn.mock.calls[0]![0]).toMatchObject({
      body: {
        stages: undefined,
        specVersion: { id: "41200007" },
        sourceDataset: undefined,
        binding: { id: "41300001" },
        predicate: { field: "service", values: ["api", "a,b"] },
        sampleSize: 5,
      },
      startTime: "2026-10-01T00:00:00.000Z",
      endTime: "2026-10-01T01:00:00.000Z",
    });
  });

  const dataset = { sourceDatasetId: "41000001" };
  test.each([
    [dataset, "Set --file or --version-id."],
    [
      { ...BASE_FLAGS, versionId: "7" },
      "Set only one of --file and --version-id.",
    ],
    [{ file: "a.json" }, "Set --source-dataset-id or --binding-id."],
    [
      { ...BASE_FLAGS, bindingId: "9" },
      "Set only one of --source-dataset-id and --binding-id.",
    ],
    [{ ...BASE_FLAGS, field: "a" }, "Use --field and --value together."],
    [{ ...BASE_FLAGS, value: ["a"] }, "Use --field and --value together."],
    [{ ...BASE_FLAGS, start: "yesterday" }, "--start must be an ISO 8601"],
    [{ ...BASE_FLAGS, end: "soon" }, "--end must be an ISO 8601"],
  ])("refuses %j before any request", async (flags, message) => {
    const { stderr, exitCode } = await runPreview(flags);
    expect(previewFn).not.toHaveBeenCalled();
    expect(stderr).toContain(message);
    expect(exitCode).toBe(1);
  });

  test("shows an error of one row with the row and still succeeds", async () => {
    previewFn.mockResolvedValue(
      response({
        rows: [
          {
            input: {},
            output: null,
            errors: [
              { type: "row_rejected", field: "timestamp", message: "no time" },
            ],
          },
        ],
      }),
    );
    const { stdout, stderr, exitCode } = await runPreview();
    expect(stdout).toContain("1 with errors");
    expect(stdout).toContain(
      "Row 1 (no output)\n  ⚠ timestamp: no time (row_rejected)",
    );
    expect(stderr).toBe("");
    expect(exitCode).toBeUndefined();
  });

  test("shows an error of one row next to the output of that row", async () => {
    const [row] = response().rows;
    previewFn.mockResolvedValue(
      response({
        rows: [
          {
            ...row!,
            errors: [
              { type: "row_rejected", field: "timestamp", message: "no time" },
            ],
          },
        ],
      }),
    );
    const { stdout } = await runPreview();
    expect(stdout).toContain("1 with errors");
    expect(stdout).toMatch(
      /Row 1\n(.*\n)*? +body +hello\n(.*\n)*? +⚠ timestamp: no time \(row_rejected\)/,
    );
  });

  test("quotes control characters, cuts long values and shows null", async () => {
    previewFn.mockResolvedValue(
      response({
        rows: [
          {
            input: {},
            output: outputStub({
              timestamp: "\u001b[2Jx\ny\u009b2J",
              observed_timestamp: null,
              body: "z".repeat(1000),
              attributes: {},
            }),
            errors: [],
          },
        ],
      }),
    );
    const { stdout } = await runPreview();
    expect(stdout).toContain(String.raw`"\u001b[2Jx\ny\u009b2J"`);
    expect(stdout).toMatch(/observed_timestamp +null\n/);
    expect(stdout).toMatch(/attributes\.ratio +null\n/);
    expect(stdout).toMatch(/body +z{199}…\n/);
  });

  const binding = { file: "stages.json", bindingId: "41300001" };
  test.each([
    ["no logs in a dataset", 0, BASE_FLAGS, "found no logs to sample"],
    ["no logs for a binding", 0, binding, "A new binding has no logs"],
    ["filtered logs", 12, BASE_FLAGS, "No rows from about 12 log(s)"],
  ])("explains a result without rows: %s", async (_, count, flags, text) => {
    const meta = { totalCount: 0, sampledFrom: count, truncated: false };
    previewFn.mockResolvedValue(response({ ...EMPTY, meta }));
    const { stdout, exitCode } = await runPreview(flags);
    expect(stdout).toContain("No rows");
    expect(stdout).toContain(text);
    expect(exitCode).toBeUndefined();
  });

  test.each([
    { format: "json" },
    { json: true },
    { json: true, format: "csv" },
  ] as const)("%j prints the whole response", async (flags) => {
    const { stdout, exitCode } = await runPreview({
      ...BASE_FLAGS,
      ...flags,
    });
    const printed = JSON.parse(stdout) as PipelinePreviewResponse;
    expect(printed.meta.sampledFrom).toBe(4300);
    expect(printed.rows[0]!.input).toEqual({ body: "raw text" });
    expect(exitCode).toBeUndefined();
  });

  test("--format csv prints the rows", async () => {
    const { stdout } = await runPreview({ ...BASE_FLAGS, format: "csv" });
    const lines = stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("input,output,errors");
  });

  test.each([
    ["text", {}],
    ["json", { json: true }],
    ["csv", { format: "csv" }],
  ] as const)(
    "%s output exits 1 and prints every problem when stages cannot run",
    async (kind, flags) => {
      previewFn.mockResolvedValue(FAILED);
      const { stdout, stderr, exitCode } = await runPreview({
        ...BASE_FLAGS,
        ...flags,
      });
      expect(exitCode).toBe(1);
      expect(stderr).toContain(
        [
          "Error: 2 problems in stages",
          "  stage 0, field a, /0/map: bad path",
          "  no validFrom",
        ].join("\n"),
      );
      expect(stderr).toContain("Error: wrong input type");
      expect(stdout).not.toContain("No rows");
      if (kind === "json") expect(JSON.parse(stdout)).toEqual(FAILED);
    },
  );

  test.each([{}, { json: true }, { format: "csv" }] as const)(
    "%j warns on stderr when a size limit cut the result",
    async (flags) => {
      previewFn.mockResolvedValue(
        response({ meta: { totalCount: 1, sampledFrom: 9, truncated: true } }),
      );
      const { stdout, stderr, exitCode } = await runPreview({
        ...BASE_FLAGS,
        ...flags,
      });
      expect(stderr).toContain("reached a size limit");
      expect(stdout).not.toContain("reached a size limit");
      expect(exitCode).toBeUndefined();
    },
  );

  test("reports what the server could not find", async () => {
    previewFn.mockRejectedValue(
      apiError(404, "not_found", "dataset 41000001 not found"),
    );
    const { stderr, exitCode } = await runPreview();
    expect(exitCode).toBe(1);
    expect(stderr).toContain("HTTP 404: dataset 41000001 not found");
  });
});
