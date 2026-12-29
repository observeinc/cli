import { mock } from "bun:test";
import { ResponseError } from "../../rest/generated/runtime";
import {
  DatasetAccelerationState,
  DatasetAccelerationType,
  DatasetContentType,
  DatasetDataType,
  type SourceDatasetResource,
  SourceDatasetIngestStatus,
  SourceDatasetKindRead,
  SourceDatasetSchemaTypeRead,
  DatasetStorage,
} from "../../rest/generated";

export const loadConfigStub = mock(() => ({
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
}));

export function sourceDatasetStub(
  overrides: Partial<SourceDatasetResource> = {},
): SourceDatasetResource {
  return {
    id: "41000001",
    label: "Logs/checkout",
    isSource: true,
    description: "checkout logs",
    icon: null,
    objectTags: {},
    contentType: DatasetContentType.Log,
    fieldList: [
      {
        name: "body",
        type: { tag: DatasetDataType.String },
        indexDefs: [],
        linkDesc: null,
        isEnum: false,
        isSearchable: true,
        isHidden: null,
        isConst: false,
        isMetric: false,
      },
    ],
    dataSource: {
      kind: SourceDatasetKindRead.Ingest,
      ingest: {
        storage: DatasetStorage.Native,
        schemaType: SourceDatasetSchemaTypeRead.OtelLogs,
        iceberg: null,
        metadataDataset: null,
      },
      shareIn: null,
    },
    dataRetentionDays: null,
    effectiveDataRetentionDays: 30,
    accelerationType: DatasetAccelerationType.InsertOnly,
    accelerationState: DatasetAccelerationState.Accelerated,
    correlationTags: [],
    ingestStatus: SourceDatasetIngestStatus.Receiving,
    sharedSourceDatasets: [],
    createdBy: { id: "1" },
    updatedBy: { id: "1" },
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    ...overrides,
  };
}

export function pipelineDatasetStub(
  overrides: Partial<SourceDatasetResource> = {},
): SourceDatasetResource {
  return sourceDatasetStub({
    id: "41000002",
    label: "Logs/checkout-parsed",
    dataSource: {
      kind: SourceDatasetKindRead.Pipeline,
      ingest: null,
      pipeline: { bindingCount: 0 },
      shareIn: null,
    },
    ...overrides,
  });
}

export function apiError(status: number, type: string, message: string) {
  return new ResponseError(
    new Response(JSON.stringify({ type, message }), {
      status,
      statusText: "",
      headers: { "content-type": "application/json" },
    }),
  );
}
