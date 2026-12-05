import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

export async function deleteDatasetCorrelationTag({
  config,
  datasetId,
  id,
}: {
  config: Config;
  datasetId: string;
  id: string;
}): Promise<void> {
  const sdk = new ObserveRestSDK(config);
  await sdk.datasetApi.deleteDatasetCorrelationTag({ datasetId, id });
}
