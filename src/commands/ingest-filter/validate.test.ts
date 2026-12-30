import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import type { Config } from "../../lib/config";
import type { IngestFiltersValidateResponse } from "../../rest/generated";
import type { ValidateIngestFilterDeps } from "./validate";
import { validate } from "./validate";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const loadConfigFn = mock(() => config);
const validateIngestFilterFn = mock(
  (
    _params: Parameters<
      NonNullable<ValidateIngestFilterDeps["validateIngestFilter"]>
    >[0],
  ) => Promise.resolve<IngestFiltersValidateResponse>({ errors: [] }),
);

const deps: ValidateIngestFilterDeps = {
  loadConfig: loadConfigFn,
  validateIngestFilter: validateIngestFilterFn,
};

const invalid: IngestFiltersValidateResponse = {
  errors: [
    {
      type: "SyntaxError",
      message: "unexpected token",
      span: { start: { row: 1, col: 7 } },
    },
  ],
};

const flags = { dataset: "41000001", pipeline: "filter true" };

describe("ingest-filter validate", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    validateIngestFilterFn.mockClear();
  });

  test("reports a valid expression and exits 0", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await validate.call(context, flags, deps);

    expect(validateIngestFilterFn.mock.calls[0]![0]).toEqual({
      config,
      ingestFiltersValidateRequest: {
        sourceDataset: { id: "41000001" },
        pipeline: "filter true",
      },
    });
    expect(stdout.join("")).toContain("Ingest filter expression is valid.");
    expect(getExitCode()).toBeFalsy();
  });

  test("prints compiler errors with position and exits 1", async () => {
    validateIngestFilterFn.mockImplementationOnce(() =>
      Promise.resolve(invalid),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await validate.call(context, flags, deps);

    expect(stderr.join("")).toContain("1:7");
    expect(stderr.join("")).toContain("unexpected token");
    expect(getExitCode()).toBe(1);
  });

  test("omits the position when the span has no row and column", async () => {
    validateIngestFilterFn.mockImplementationOnce(() =>
      Promise.resolve({
        errors: [{ type: "SyntaxError", message: "bad", span: { start: {} } }],
      }),
    );
    const { context, stderr } = createMockContext();
    await validate.call(context, flags, deps);

    expect(stderr.join("")).toContain("bad");
    expect(stderr.join("")).not.toContain("undefined");
  });

  test("--json prints the response and still exits 1 on errors", async () => {
    validateIngestFilterFn.mockImplementationOnce(() =>
      Promise.resolve(invalid),
    );
    const { context, stdout, getExitCode } = createMockContext();
    await validate.call(context, { ...flags, json: true }, deps);

    expect(JSON.parse(stdout.join(""))).toEqual(invalid);
    expect(getExitCode()).toBe(1);
  });

  test("--format json exits 0 when valid", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await validate.call(context, { ...flags, format: "json" }, deps);

    expect(JSON.parse(stdout.join(""))).toEqual({ errors: [] });
    expect(getExitCode()).toBeFalsy();
  });

  test("exits with code 1 on API error", async () => {
    validateIngestFilterFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Forbidden")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await validate.call(context, flags, deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Forbidden");
  });
});
