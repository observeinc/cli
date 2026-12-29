import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import type { listSourceDatasets } from "../../rest/source-dataset/list-source-datasets";
import { list } from "./list";
import {
  apiError,
  loadConfigStub,
  pipelineDatasetStub,
  sourceDatasetStub,
} from "./test-fixtures";

suppressAnsiColor();

const listFn = mock<typeof listSourceDatasets>(() =>
  Promise.resolve({
    sourceDatasets: [sourceDatasetStub()],
    meta: { totalCount: 1 },
  }),
);
const deps = { loadConfig: loadConfigStub, listSourceDatasets: listFn };

describe("source-dataset list", () => {
  beforeEach(() => {
    listFn.mockClear();
  });

  test("combines --match and --filter into one CEL filter", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      { match: "check", filter: 'label.matches("^Logs/")', limit: 100 },
      deps,
    );
    const [args] = listFn.mock.calls[0]!;
    expect(args.filter).toContain("label");
    expect(args.filter).toContain("&&");
    expect(args.limit).toBe(100);
  });

  test("emits JSON with --json", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { json: true, limit: 100 }, deps);
    const payload = JSON.parse(stdout.join("")) as { id: string }[];
    expect(payload[0]!.id).toBe("41000001");
  });

  test("renders a table by default", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Logs/checkout");
    expect(out).toContain("OtelLogs");
    expect(out).toContain("Receiving");
  });

  test("--fields picks the columns and expands for ingest stats", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        sourceDatasets: [
          sourceDatasetStub({
            ingestStats: {
              observations: [],
              volumeBytes: [],
              observationsLastHour: 1234,
              bytesLastHour: 98765,
              firstIngest: null,
              lastIngest: null,
            },
          }),
        ],
        meta: { totalCount: 1 },
      }),
    );
    const { context, stdout } = createMockContext();
    await list.call(
      context,
      { limit: 100, fields: ["id", "bytesLastHour"] },
      deps,
    );
    expect(listFn.mock.calls[0]![0].expand).toBe(true);
    const out = stdout.join("");
    expect(out).toContain("98765");
    expect(out).toContain("BYTES (1H)");
    expect(out).not.toContain("Logs/checkout");
  });

  describe("with a pipeline dataset in the page", () => {
    beforeEach(() => {
      listFn.mockImplementationOnce(() =>
        Promise.resolve({
          sourceDatasets: [pipelineDatasetStub(), sourceDatasetStub()],
          meta: { totalCount: 2 },
        }),
      );
    });

    test("--fields kind shows the kind of each row", async () => {
      const { context, stdout } = createMockContext();
      await list.call(
        context,
        { limit: 100, fields: ["id", "label", "kind"] },
        deps,
      );
      const out = stdout.join("\n");
      expect(out).toMatch(/ID\s+NAME\s+KIND/);
      expect(out).toMatch(/41000002\s+Logs\/checkout-parsed\s+Pipeline/);
      expect(out).toMatch(/41000001\s+Logs\/checkout\s+Ingest/);
    });

    test("the default table lists it without a KIND column", async () => {
      const { context, stdout, getExitCode } = createMockContext();
      await list.call(context, { limit: 100 }, deps);
      const out = stdout.join("\n");
      expect(getExitCode()).toBeUndefined();
      expect(out).toContain("Logs/checkout-parsed");
      expect(out).toContain("TYPE");
      expect(out).not.toContain("KIND");
    });

    test("csv and json carry its data source", async () => {
      const csv = createMockContext();
      await list.call(csv.context, { limit: 100, format: "csv" }, deps);
      expect(csv.stdout.join("")).toContain(
        '"{""kind"":""Pipeline"",""ingest"":null,""pipeline"":{""bindingCount"":0},""shareIn"":null}"',
      );

      listFn.mockImplementationOnce(() =>
        Promise.resolve({
          sourceDatasets: [pipelineDatasetStub()],
          meta: { totalCount: 1 },
        }),
      );
      const json = createMockContext();
      await list.call(json.context, { limit: 100, json: true }, deps);
      expect(JSON.parse(json.stdout.join(""))).toEqual([pipelineDatasetStub()]);
    });
  });

  test("does not expand for the default columns", async () => {
    const { context } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    expect(listFn.mock.calls[0]![0].expand).toBeUndefined();
  });

  test("points at the next page while totalCount says there are more", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        sourceDatasets: [sourceDatasetStub()],
        meta: { totalCount: 3 },
      }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100, offset: 1 }, deps);
    const out = stdout.join("");
    expect(out).toContain("(3 total)");
    expect(out).toContain("--offset 2");
  });

  test("omits the total and the hint on the last page of an unknown total", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        sourceDatasets: [sourceDatasetStub()],
        meta: { totalCount: -1 },
      }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    const out = stdout.join("");
    expect(out).not.toContain("total");
    expect(out).not.toContain("--offset");
  });

  test("shows the friendly message when the API is not enabled", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.reject(
        apiError(403, "feature_not_enabled", "not enabled for customer 123"),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
    expect(stderr.join("")).not.toContain("customer 123");
  });

  test("keeps the server message for a permission 403", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.reject(
        apiError(403, "failed_authorization", "permission denied"),
      ),
    );
    const { context, stderr } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    expect(stderr.join("")).toContain("permission denied");
  });
});
