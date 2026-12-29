import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { PipelineBindingResource } from "../generated";

export async function getPipelineBinding({
  config,
  id,
  expand,
}: {
  config: Config;
  id: string;
  expand?: boolean;
}): Promise<PipelineBindingResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.getPipelineBinding({ bindingId: id, expand });
}
