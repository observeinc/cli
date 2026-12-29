import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

export async function deletePipelineSpec({
  config,
  id,
}: {
  config: Config;
  id: string;
}): Promise<void> {
  const sdk = new ObserveRestSDK(config);
  await sdk.ingestPipelinesApi.deletePipelineSpec({ specId: id });
}
