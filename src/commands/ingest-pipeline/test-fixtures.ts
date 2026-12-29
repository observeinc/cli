import { mock } from "bun:test";
import {
  PipelineInputSchemaType,
  type PipelineSpecResource,
  ResponseError,
} from "../../rest/generated";

export const loadConfigStub = mock(() => ({
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
}));

export function specStub(
  overrides: Partial<PipelineSpecResource> = {},
): PipelineSpecResource {
  return {
    id: "41100005",
    name: "app/service-logs",
    description: "service logs",
    inputSchemaType: PipelineInputSchemaType.OtelLogs,
    latestVersion: {
      id: "41200007",
      record: { version: "1.2.0", specName: "app/service-logs" },
    },
    versionCount: 3,
    createdAt: "2026-10-01T00:00:00Z",
    createdBy: { id: "42", label: "Ada Lovelace" },
    updatedAt: "2026-10-02T00:00:00Z",
    updatedBy: { id: "43" },
    ...overrides,
  };
}

export function responseError(status: number, body: string) {
  return new ResponseError(new Response(body, { status }));
}

export function apiError(
  status: number,
  type: string,
  message: string,
  details?: unknown,
) {
  return responseError(status, JSON.stringify({ type, message, details }));
}
