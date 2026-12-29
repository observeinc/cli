import {
  PipelineColumn,
  PipelineColumnType,
  PipelineInputSchemaType,
  PipelineStageKind,
  type PipelineSpecVersionResource,
} from "../../../rest/generated";

export function versionStub(
  overrides: Partial<PipelineSpecVersionResource> = {},
): PipelineSpecVersionResource {
  return {
    id: "41200007",
    spec: {
      id: "41100005",
      record: {
        name: "app/service-logs",
        inputSchemaType: PipelineInputSchemaType.OtelLogs,
      },
    },
    version: "1.2.0",
    description: "add severity",
    stages: [
      {
        kind: PipelineStageKind.Filter,
        map: null,
        filter: { keepWhen: { inputPath: "attributes.keep" } },
      },
    ],
    outputSchema: [
      {
        column: PipelineColumn.Timestamp,
        key: null,
        type: PipelineColumnType.Timestamp,
      },
      {
        column: PipelineColumn.Attributes,
        key: "service",
        type: PipelineColumnType.String,
      },
    ],
    createdAt: "2026-10-01T00:00:00Z",
    createdBy: { id: "42", label: "Ada Lovelace" },
    ...overrides,
  };
}
