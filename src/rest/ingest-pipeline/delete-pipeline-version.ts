import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

export async function deletePipelineVersion({
  config,
  specId,
  versionId,
}: {
  config: Config;
  specId: string;
  versionId: string;
}): Promise<void> {
  const sdk = new ObserveRestSDK(config);
  await sdk.ingestPipelinesApi.deletePipelineSpecVersion({ specId, versionId });
}
