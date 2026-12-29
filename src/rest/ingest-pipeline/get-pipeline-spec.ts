import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { PipelineSpecResource } from "../generated";

export async function getPipelineSpec({
  config,
  id,
  expand,
}: {
  config: Config;
  id: string;
  expand?: boolean;
}): Promise<PipelineSpecResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.getPipelineSpec({ specId: id, expand });
}
