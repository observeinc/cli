import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { deleteDatasetCorrelationTag } from "../../../rest/dataset/delete-dataset-correlation-tag";
import type { listDatasetCorrelationTags } from "../../../rest/dataset/list-dataset-correlation-tags";
import { remove } from "./delete";
import {
  apiError,
  flagOffTag,
  loadConfigStub,
  readStub,
} from "./test-fixtures";

suppressAnsiColor();

const listFn = mock<typeof listDatasetCorrelationTags>(() =>
  Promise.resolve(readStub()),
);
const deleteFn = mock<typeof deleteDatasetCorrelationTag>(() =>
  Promise.resolve(),
);
const confirmFn = mock((_name: string) => Promise.resolve(true));

function depsWith(answer?: boolean) {
  confirmFn.mockImplementation(() => Promise.resolve(answer ?? true));
  return {
    loadConfig: loadConfigStub,
    listDatasetCorrelationTags: listFn,
    deleteDatasetCorrelationTag: deleteFn,
    ...(answer !== undefined && { confirmFn }),
  };
}

const own = { tag: "service.name", field: "attrs", path: "svc" };

describe("dataset correlation-tag delete", () => {
  beforeEach(() => {
    listFn.mockClear();
    listFn.mockImplementation(() => Promise.resolve(readStub()));
    deleteFn.mockClear();
    deleteFn.mockImplementation(() => Promise.resolve());
    confirmFn.mockClear();
  });

  test("with --yes, still reads the dataset, then deletes", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(
      context,
      { ...own, yes: true },
      "42",
      "AXsiown",
      depsWith(true),
    );

    expect(getExitCode()).toBeUndefined();
    expect(listFn).toHaveBeenCalledTimes(1);
    expect(confirmFn).not.toHaveBeenCalled();
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({
      datasetId: "42",
      id: "AXsiown",
    });
    const out = stdout.join("");
    expect(out).toContain(
      "Removed correlation tag service.name from field attrs, path svc, on dataset Logs/checkout (42).",
    );
    expect(out).toContain(
      "If this dataset also inherits the same mapping, it now shows as inherited.",
    );
  });

  test("deletes from, and names, the dataset by the server's id", async () => {
    const done = createMockContext();
    await remove.call(
      done.context,
      { ...own, yes: true },
      "042",
      "AXsiown",
      depsWith(),
    );
    expect(listFn.mock.calls[0]![0].datasetId).toBe("042");
    expect(deleteFn.mock.calls[0]![0].datasetId).toBe("42");
    expect(done.stdout.join("")).toContain("on dataset Logs/checkout (42).");

    const refused = createMockContext();
    await remove.call(
      refused.context,
      { ...own, yes: true },
      "042",
      "AXsigone",
      depsWith(),
    );
    expect(refused.stderr.join("")).toContain(
      "Dataset 42 has no mapping with id AXsigone.",
    );
  });

  test("--json prints the removed mapping", async () => {
    const { context, stdout } = createMockContext();
    await remove.call(
      context,
      { ...own, yes: true, json: true },
      "42",
      "AXsiown",
      depsWith(),
    );
    expect(JSON.parse(stdout.join(""))).toEqual({
      datasetId: "42",
      id: "AXsiown",
      tag: "service.name",
      field: "attrs",
      path: "svc",
      removed: true,
    });
  });

  test("deletes by id alone, describing the mapping from the read", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(
      context,
      { yes: true, json: true },
      "42",
      "AXsiwhole",
      depsWith(),
    );
    expect(getExitCode()).toBeUndefined();
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({
      datasetId: "42",
      id: "AXsiwhole",
    });
    expect(JSON.parse(stdout.join(""))).toEqual({
      datasetId: "42",
      id: "AXsiwhole",
      tag: "host.name",
      field: "host",
      path: "",
      removed: true,
    });
  });

  test("asks for confirmation, naming the mapping and dataset from the read", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(context, {}, "42", "AXsiown", depsWith(true));
    expect(getExitCode()).toBeUndefined();
    expect(confirmFn.mock.calls[0]![0]).toBe(
      "service.name on attrs, path svc, on dataset Logs/checkout (42)",
    );
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(stdout.join("")).toContain(
      "Removed correlation tag service.name from field attrs, path svc, on dataset Logs/checkout (42).",
    );
  });

  test("a declined confirmation deletes nothing", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, own, "42", "AXsiown", depsWith(false));
    expect(getExitCode()).toBe(1);
    expect(deleteFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("Deletion cancelled.");
  });

  test("without a TTY and without --yes, stops before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, own, "42", "AXsiown", depsWith());
    expect(getExitCode()).toBe(1);
    expect(listFn).not.toHaveBeenCalled();
    expect(deleteFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain(
      "Deleting a correlation tag mapping is irreversible. Use --yes to confirm in non-interactive mode.",
    );
  });

  test("--json without --yes is refused before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(
      context,
      { ...own, json: true },
      "42",
      "AXsiown",
      depsWith(true),
    );
    expect(getExitCode()).toBe(1);
    expect(listFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("--json needs --yes");
  });

  test("rejects a non-numeric dataset id", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(
      context,
      { ...own, yes: true },
      "logs",
      "AXsiown",
      depsWith(),
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Dataset IDs are numeric: logs");
    expect(listFn).not.toHaveBeenCalled();
  });

  describe("refuses without sending a DELETE", () => {
    test.each([
      {
        name: "while ids are missing",
        read: () => readStub([flagOffTag]),
        mappingId: "AXsiown",
        flags: own,
        message: FEATURE_NOT_ENABLED_MESSAGE,
      },
      {
        name: "an id the dataset does not have",
        read: () => readStub(),
        mappingId: "AXsigone",
        flags: own,
        message: "Dataset 42 has no mapping with id AXsigone.",
      },
      {
        name: "a dataset with no mappings",
        read: () => readStub([]),
        mappingId: "AXsigone",
        flags: {},
        message: "Dataset 42 has no correlation tags",
      },
      {
        name: "an id that names another mapping",
        read: () => readStub(),
        mappingId: "AXsiown",
        flags: { tag: "host.name" },
        message: "That does not match --tag host.name. Nothing was deleted.",
      },
      {
        name: "an inherited mapping",
        read: () => readStub(),
        mappingId: "AXsiinherited",
        flags: {},
        message: "Inherited from dataset Logs/raw (41).",
      },
      {
        name: "a mapping a discovery rule manages",
        read: () => readStub(),
        mappingId: "AXsirule",
        flags: {},
        message: 'Discovery rule "aws-region" manages this mapping',
      },
    ])("$name", async ({ read, mappingId, flags, message }) => {
      listFn.mockImplementation(() => Promise.resolve(read()));
      const { context, stderr, getExitCode } = createMockContext();
      await remove.call(
        context,
        { ...flags, yes: true },
        "42",
        mappingId,
        depsWith(),
      );
      expect(getExitCode()).toBe(1);
      expect(deleteFn).not.toHaveBeenCalled();
      expect(stderr.join("")).toContain(message);
    });
  });

  test("reports a missing dataset on the read", async () => {
    listFn.mockImplementation(() =>
      Promise.reject(apiError(404, "not_found", "not found")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(
      context,
      { ...own, yes: true },
      "42",
      "AXsiown",
      depsWith(),
    );
    expect(getExitCode()).toBe(1);
    expect(deleteFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("Dataset not found: 42");
  });

  test("reports other read failures with the server message", async () => {
    listFn.mockImplementation(() =>
      Promise.reject(apiError(500, "internal", "boom")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(
      context,
      { ...own, yes: true },
      "42",
      "AXsiown",
      depsWith(),
    );
    expect(getExitCode()).toBe(1);
    expect(deleteFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("HTTP 500: boom");
  });

  describe("maps DELETE errors", () => {
    test.each([
      {
        status: 404,
        type: "not_found",
        message: "Mapping AXsiown no longer exists on dataset 42.",
      },
      {
        status: 409,
        type: "correlation_tag_inherited",
        message:
          "Mapping AXsiown is inherited from an upstream dataset. Only that dataset can remove it",
      },
      {
        status: 409,
        type: "correlation_tag_rule_managed",
        message:
          "A discovery rule manages this mapping, so the API refuses to remove it.",
      },
      {
        status: 409,
        type: "correlation_tag_system_managed",
        message:
          "Observe created and manages this mapping; it cannot be removed.",
      },
      {
        status: 403,
        type: "feature_not_enabled",
        message: FEATURE_NOT_ENABLED_MESSAGE,
      },
      { status: 500, type: "internal", message: "HTTP 500: boom" },
    ])("$status $type", async ({ status, type, message }) => {
      deleteFn.mockImplementation(() =>
        Promise.reject(apiError(status, type, "boom")),
      );
      const { context, stderr, getExitCode } = createMockContext();
      await remove.call(
        context,
        { ...own, yes: true },
        "42",
        "AXsiown",
        depsWith(),
      );
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain(message);
    });
  });
});
