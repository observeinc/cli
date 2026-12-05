import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

export async function createDatasetCorrelationTag({
  config,
  datasetId,
  tag,
  field,
  path,
}: {
  config: Config;
  datasetId: string;
  tag: string;
  field: string;
  path: string;
}) {
  const sdk = new ObserveRestSDK(config);
  return sdk.datasetApi.createDatasetCorrelationTag({
    datasetId,
    datasetCorrelationTagCreateRequest: { tag, path: { field, path } },
  });
}
