import {
  DatasetContentType,
  PipelineBindingState,
  type PipelineBindingResource,
  PipelineCopyKind,
  PipelineHealth,
  PipelineInputSchemaType,
} from "../../../rest/generated";

export function datasetRef(id: string, label: string) {
  return {
    id,
    record: {
      label,
      description: "",
      iconUrl: "",
      contentType: DatasetContentType.OTelLog,
    },
  };
}

export const RAW_COPY = {
  kind: PipelineCopyKind.RawDataset,
  pipelineDataset: null,
  rawDataset: datasetRef("41100030", "app/raw"),
};

export function statusStub(
  overrides: Partial<PipelineBindingResource["status"]> = {},
): PipelineBindingResource["status"] {
  return {
    state: PipelineBindingState.Active,
    stateChangedAt: "2026-10-02T00:01:00Z",
    lastError: null,
    health: PipelineHealth.Healthy,
    healthMessage: null,
    lastHealthCheckAt: "2026-10-02T00:05:00Z",
    ...overrides,
  };
}

export function bindingStub(
  overrides: Partial<PipelineBindingResource> = {},
): PipelineBindingResource {
  return {
    id: "41300001",
    label: "Shop logs",
    description: "cart and checkout",
    inputSchemaType: PipelineInputSchemaType.OtelLogs,
    specVersion: {
      id: "41200007",
      record: { version: "1.2.0", specName: "app/service-logs" },
    },
    predicate: {
      field: "serviceName",
      values: ["cart", "checkout"],
      routedOn: 'resource_attributes["service.name"]',
    },
    pipelineDataset: datasetRef("41100020", "app/shaped"),
    copyTo: null,
    enabled: true,
    status: statusStub(),
    createdAt: "2026-10-01T00:00:00Z",
    createdBy: { id: "42", label: "Ada Lovelace" },
    updatedAt: "2026-10-02T00:00:00Z",
    updatedBy: { id: "43" },
    ...overrides,
  };
}
