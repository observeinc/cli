import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { createDatasetCorrelationTag } from "../../../rest/dataset/create-dataset-correlation-tag";
import { create } from "./create";
import { apiError, loadConfigStub } from "./test-fixtures";

suppressAnsiColor();

const echoCreate: typeof createDatasetCorrelationTag = (args) =>
  Promise.resolve({
    id: "AXsinew",
    tag: args.tag,
    path: { field: args.field, path: args.path },
    origin: { id: "42" },
    createdBy: { id: "7" },
    discoveryRuleAlias: null,
  });

const createFn = mock(echoCreate);

const deps = {
  loadConfig: loadConfigStub,
  createDatasetCorrelationTag: createFn,
};

const flags = { tag: "service.name", field: "attrs", path: "svc" };

describe("dataset correlation-tag create", () => {
  beforeEach(() => {
    createFn.mockReset();
    createFn.mockImplementation(echoCreate);
  });

  test("adds the mapping and prints its id", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await create.call(context, flags, "42", deps);

    expect(getExitCode()).toBeUndefined();
    expect(createFn.mock.calls[0]![0]).toMatchObject({
      datasetId: "42",
      tag: "service.name",
      field: "attrs",
      path: "svc",
    });
    expect(stdout.join("")).toContain(
      "Added correlation tag service.name to field attrs, path svc, on dataset 42. Mapping id: AXsinew.",
    );
  });

  test("names the dataset by the server's id", async () => {
    const { context, stdout } = createMockContext();
    await create.call(context, flags, "042", deps);
    expect(createFn.mock.calls[0]![0].datasetId).toBe("042");
    expect(stdout.join("")).toContain("on dataset 42.");
  });

  test("--path defaults to the whole field", async () => {
    const { context, stdout } = createMockContext();
    await create.call(
      context,
      { tag: "service.name", field: "attrs" },
      "42",
      deps,
    );
    expect(createFn.mock.calls[0]![0].path).toBe("");
    expect(stdout.join("")).toContain("path (whole field)");
  });

  test("--json prints the created mapping only", async () => {
    const { context, stdout } = createMockContext();
    await create.call(context, { ...flags, json: true }, "42", deps);
    expect(JSON.parse(stdout.join(""))).toEqual({
      datasetId: "42",
      id: "AXsinew",
      tag: "service.name",
      field: "attrs",
      path: "svc",
    });
  });

  test("rejects a tag over 127 bytes, even under 127 characters", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { ...flags, tag: "日".repeat(43) }, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(createFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("--tag must be 1-127 bytes");
  });

  test("rejects an empty field", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { ...flags, field: "" }, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(createFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("--field is required");
  });

  test("rejects a non-numeric dataset id", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, "logs", deps);
    expect(getExitCode()).toBe(1);
    expect(createFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("Dataset IDs are numeric: logs");
  });

  test("on 409, keeps the server message and points at list", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(apiError(409, "conflict", "mapping already exists")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("mapping already exists");
    expect(stderr.join("")).toContain(
      "Dataset 42 already has this mapping. Run 'observe dataset correlation-tag list 42' to see it.",
    );
  });

  test("on a full quota, keeps the server message and says to remove one", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(apiError(403, "quota_exceeded", "too many mappings")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("too many mappings");
    expect(stderr.join("")).toContain("Remove a mapping first.");
  });

  test("while the write API is off, prints the friendly message", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(apiError(403, "feature_not_enabled", "not enabled")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
    expect(stderr.join("")).not.toContain("Remove a mapping first.");
  });

  test("on 400, prints the server message", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(apiError(400, "bad_request", "unknown field attrs")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("unknown field attrs");
  });

  test("reports a missing dataset", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(apiError(404, "not_found", "not found")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Dataset not found: 42");
  });
});
