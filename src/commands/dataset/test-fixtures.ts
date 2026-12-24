import {
  type DatasetChangeImpact,
  DatasetDataType,
  DatasetDatasetKind,
  DatasetDefinitionType,
  type DatasetResource,
} from "../../rest/generated";
import type { LocalContext } from "../../context";
import { createMockContext } from "../../test-helpers";

export { apiError, loadConfigStub } from "./correlation-tag/test-fixtures";

export const DATASET_ID = "41000002";

export async function captureRun(
  run: (context: LocalContext) => Promise<void>,
) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await run(context);
  return {
    out: stdout.join(""),
    err: stderr.join(""),
    exitCode: getExitCode(),
  };
}

export function impactStub(
  overrides: Partial<DatasetChangeImpact> = {},
): DatasetChangeImpact {
  return {
    affectedDatasets: [],
    dependencyErrors: [],
    discardedData: null,
    ...overrides,
  };
}

/** A derived dataset as the REST API returns it; only fields the CLI reads. */
export function datasetStub(
  overrides: Partial<DatasetResource> = {},
): DatasetResource {
  return {
    id: DATASET_ID,
    label: "Logs/errors",
    kind: DatasetDatasetKind.Event,
    isSource: false,
    definitionType: DatasetDefinitionType.Opal,
    managedBy: null,
    fieldList: [
      { name: "timestamp", type: { tag: DatasetDataType.Timestamp } },
      { name: "body", type: { tag: DatasetDataType.String } },
    ],
    changeImpact: impactStub(),
    ...overrides,
  } as unknown as DatasetResource;
}
