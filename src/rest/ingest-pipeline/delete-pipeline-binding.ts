import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { PipelineBindingResource } from "../generated";

export async function deletePipelineBinding({
  config,
  id,
}: {
  config: Config;
  id: string;
}): Promise<PipelineBindingResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.deletePipelineBinding({ bindingId: id });
}
