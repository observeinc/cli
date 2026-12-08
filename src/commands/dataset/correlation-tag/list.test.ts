import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import type { listDatasetCorrelationTags } from "../../../rest/dataset/list-dataset-correlation-tags";
import { IDS_MISSING_NOTE, list } from "./list";
import {
  apiError,
  flagOffTag,
  loadConfigStub,
  ownTag,
  readStub,
} from "./test-fixtures";

suppressAnsiColor();

const listFn = mock<typeof listDatasetCorrelationTags>(() =>
  Promise.resolve(readStub()),
);

const deps = { loadConfig: loadConfigStub, listDatasetCorrelationTags: listFn };

describe("dataset correlation-tag list", () => {
  beforeEach(() => {
    listFn.mockClear();
    listFn.mockImplementation(() => Promise.resolve(readStub()));
  });

  test("prints a header and a table of mappings", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await list.call(context, {}, "42", deps);

    expect(getExitCode()).toBeUndefined();
    expect(listFn.mock.calls[0]![0]).toMatchObject({ datasetId: "42" });
    const out = stdout.join("");
    expect(out).toContain("Logs/checkout (42)");
    for (const header of [
      "ID",
      "TAG",
      "FIELD",
      "PATH",
      "SOURCE",
      "RULE",
      "CREATED BY",
    ]) {
      expect(out).toContain(header);
    }
    expect(out).toMatch(
      /AXsiown\s+service\.name\s+attrs\s+svc\s+own\s+Ada Lovelace/,
    );
    expect(out).toMatch(
      /AXsiwhole\s+host\.name\s+host\s+\(whole field\)\s+own\s/,
    );
    expect(out).toContain("inherited from Logs/raw (41)");
    expect(out).toContain("inherited from 40");
    expect(out).toContain("aws-region");
    expect(out).toContain("Ada Lovelace");
    expect(out).not.toContain(IDS_MISSING_NOTE);
  });

  test("does not truncate long mapping ids", async () => {
    const id = `AXsi${"x".repeat(200)}`;
    listFn.mockImplementation(() =>
      Promise.resolve(readStub([{ ...ownTag, id }])),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, {}, "42", deps);
    expect(stdout.join("")).toContain(id);
  });

  test("says so when the dataset has no mappings", async () => {
    listFn.mockImplementation(() => Promise.resolve(readStub([])));
    const { context, stdout, getExitCode } = createMockContext();
    await list.call(context, {}, "42", deps);
    expect(getExitCode()).toBeUndefined();
    expect(stdout.join("")).toContain(
      "Dataset Logs/checkout (42) has no correlation tags.",
    );
  });

  test("--format json prints the read, keeping the raw path", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { format: "json" }, "42", deps);
    const payload = JSON.parse(stdout.join("")) as Record<string, unknown>;
    expect(payload).toEqual({
      datasetId: "42",
      label: "Logs/checkout",
      correlationTags: readStub().correlationTags,
    });
    expect(stdout.join("")).not.toContain("Fetching");
    expect(stdout.join("")).not.toContain("(whole field)");
  });

  test("--json is shorthand for --format json", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { json: true }, "42", deps);
    const payload = JSON.parse(stdout.join("")) as { datasetId: string };
    expect(payload.datasetId).toBe("42");
  });

  test("JSON for a dataset without mappings is still a payload", async () => {
    listFn.mockImplementation(() => Promise.resolve(readStub([])));
    const { context, stdout } = createMockContext();
    await list.call(context, { json: true }, "42", deps);
    const payload = JSON.parse(stdout.join("")) as {
      correlationTags: unknown[];
    };
    expect(payload.correlationTags).toEqual([]);
  });

  test("CSV has the same columns on every row", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { format: "csv" }, "42", deps);
    const lines = stdout.join("").trim().split("\n");
    expect(lines[0]).toBe(
      "id,tag,field,path,inherited,originId,originLabel,createdBy,discoveryRuleAlias",
    );
    expect(lines[1]).toBe(
      "AXsiown,service.name,attrs,svc,false,,,Ada Lovelace,",
    );
    expect(lines).toContain(
      "AXsiinherited,k8s.namespace,namespace,,true,41,Logs/raw,,",
    );
    expect(lines).toContain(
      "AXsirule,cloud.region,region,,false,,,,aws-region",
    );
  });

  test("with CSV, sends the missing-ids note to stderr and keeps stdout CSV", async () => {
    listFn.mockImplementation(() => Promise.resolve(readStub([flagOffTag])));
    const { context, stdout, stderr } = createMockContext();
    await list.call(context, { format: "csv" }, "42", deps);
    expect(stdout.join("").trim().split("\n")).toEqual([
      "id,tag,field,path,inherited,originId,originLabel,createdBy,discoveryRuleAlias",
      ",service.name,attrs,svc,,,,,",
    ]);
    expect(stderr.join("")).toBe(`${IDS_MISSING_NOTE}\n`);
  });

  test("with CSV, writes nothing to stderr when ids are present", async () => {
    const { context, stderr } = createMockContext();
    await list.call(context, { format: "csv" }, "42", deps);
    expect(stderr.join("")).toBe("");
  });

  test("warns when ids are missing, and carries the warning in JSON", async () => {
    listFn.mockImplementation(() => Promise.resolve(readStub([flagOffTag])));

    const text = createMockContext();
    await list.call(text.context, {}, "42", deps);
    expect(text.stdout.join("")).toContain(IDS_MISSING_NOTE);
    expect(text.stdout.join("")).toContain("unknown");

    const json = createMockContext();
    await list.call(json.context, { json: true }, "42", deps);
    const payload = JSON.parse(json.stdout.join("")) as { note?: string };
    expect(payload.note).toBe(IDS_MISSING_NOTE);
  });

  test("reports a missing dataset", async () => {
    listFn.mockImplementation(() =>
      Promise.reject(apiError(404, "not_found", "not found")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, {}, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Dataset not found: 42");
  });

  test("reports other errors with the server message", async () => {
    listFn.mockImplementation(() =>
      Promise.reject(apiError(500, "internal", "boom")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, {}, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("boom");
  });

  test("rejects a non-numeric dataset id before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, {}, "logs", deps);
    expect(getExitCode()).toBe(1);
    expect(listFn).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("Dataset IDs are numeric: logs");
  });
});
