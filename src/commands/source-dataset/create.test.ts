import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { createSourceDataset } from "../../rest/source-dataset/create-source-dataset";
import {
  SourceDatasetKind,
  SourceDatasetSchemaType,
  DatasetStorage,
} from "../../rest/generated";
import { buildCreateBody, create } from "./create";
import {
  apiError,
  loadConfigStub,
  pipelineDatasetStub,
  sourceDatasetStub,
} from "./test-fixtures";

suppressAnsiColor();

const createFn = mock<typeof createSourceDataset>(() =>
  Promise.resolve(sourceDatasetStub()),
);
const deps = { loadConfig: loadConfigStub, createSourceDataset: createFn };

describe("source-dataset create", () => {
  beforeEach(() => {
    createFn.mockClear();
  });

  test("builds the body from flags", () => {
    expect(
      buildCreateBody({
        label: "Logs/checkout",
        description: "d",
        objectTag: [{ team: ["core"] }],
        retentionDays: 14,
        schemaType: SourceDatasetSchemaType.OtelLogs,
      }),
    ).toEqual({
      label: "Logs/checkout",
      description: "d",
      objectTags: { team: ["core"] },
      dataRetentionDays: 14,
      dataSource: {
        kind: SourceDatasetKind.Ingest,
        ingest: {
          storage: undefined,
          schemaType: SourceDatasetSchemaType.OtelLogs,
          iceberg: undefined,
        },
      },
    });
  });

  test("leaves dataSource out when no ingest flags are set", () => {
    expect(buildCreateBody({ label: "Logs/a" })).toEqual({ label: "Logs/a" });
  });

  test("sends the storage integration with Iceberg storage", () => {
    const body = buildCreateBody({
      label: "Logs/a",
      storage: DatasetStorage.Iceberg,
      storageIntegrationId: "77",
    });
    expect(body.dataSource?.ingest?.iceberg).toEqual({
      storageIntegrationId: "77",
    });
  });

  test("rejects Iceberg without a storage integration and vice versa", () => {
    expect(() =>
      buildCreateBody({ label: "a/b", storage: DatasetStorage.Iceberg }),
    ).toThrow(/requires --storage-integration-id/);
    expect(() =>
      buildCreateBody({ label: "a/b", storageIntegrationId: "77" }),
    ).toThrow(/requires --storage Iceberg/);
  });

  test("--kind Pipeline sends an empty pipeline and no ingest", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.resolve(pipelineDatasetStub()),
    );
    const { context, stdout } = createMockContext();
    await create.call(
      context,
      { label: "Logs/checkout-parsed", kind: SourceDatasetKind.Pipeline },
      deps,
    );
    expect(createFn.mock.calls[0]![0].body).toStrictEqual({
      label: "Logs/checkout-parsed",
      dataSource: { kind: SourceDatasetKind.Pipeline, pipeline: {} },
    });
    expect(stdout.join("")).toContain("41000002");
  });

  test("--kind Pipeline keeps the other optional fields", () => {
    expect(
      buildCreateBody({
        label: "Logs/checkout-parsed",
        description: "d",
        icon: "i",
        objectTag: [{ team: ["core"] }],
        retentionDays: 14,
        kind: SourceDatasetKind.Pipeline,
      }),
    ).toStrictEqual({
      label: "Logs/checkout-parsed",
      description: "d",
      icon: "i",
      objectTags: { team: ["core"] },
      dataRetentionDays: 14,
      dataSource: { kind: SourceDatasetKind.Pipeline, pipeline: {} },
    });
  });

  test.each([
    [{ schemaType: SourceDatasetSchemaType.OtelLogs }, "--schema-type"],
    [{ storage: DatasetStorage.Native }, "--storage"],
    [{ storage: DatasetStorage.Iceberg }, "--storage"],
    [{ storageIntegrationId: "77" }, "--storage-integration-id"],
    [
      {
        schemaType: SourceDatasetSchemaType.OtelLogs,
        storage: DatasetStorage.Iceberg,
        storageIntegrationId: "77",
      },
      "--schema-type, --storage, --storage-integration-id",
    ],
  ])("--kind Pipeline with %j is refused, naming %s", async (flags, named) => {
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(
      context,
      { label: "Logs/a", kind: SourceDatasetKind.Pipeline, ...flags },
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(createFn).not.toHaveBeenCalled();
    expect(stderr.join("").trim()).toEndWith(
      `--kind Pipeline cannot be used with ${named}`,
    );
  });

  test.each([{}, { kind: SourceDatasetKind.Ingest }])(
    "an ingest dataset created with %j has the same body",
    (kindFlag) => {
      expect(buildCreateBody({ label: "Logs/a", ...kindFlag })).toStrictEqual({
        label: "Logs/a",
      });
      expect(
        buildCreateBody({
          label: "Logs/a",
          schemaType: SourceDatasetSchemaType.OtelLogs,
          ...kindFlag,
        }),
      ).toStrictEqual({
        label: "Logs/a",
        dataSource: {
          kind: SourceDatasetKind.Ingest,
          ingest: {
            storage: undefined,
            schemaType: SourceDatasetSchemaType.OtelLogs,
            iceberg: undefined,
          },
        },
      });
    },
  );

  test("prints the created id", async () => {
    const { context, stdout } = createMockContext();
    await create.call(context, { label: "Logs/checkout" }, deps);
    expect(createFn.mock.calls[0]![0].body).toEqual({ label: "Logs/checkout" });
    expect(stdout.join("")).toContain("41000001");
  });

  test("on a taken name, shows the server message and points to update", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(apiError(409, "already_exists", "label already exists")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { label: "Logs/checkout" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("label already exists");
    expect(stderr.join("")).toContain("observe source-dataset update");
  });
});
