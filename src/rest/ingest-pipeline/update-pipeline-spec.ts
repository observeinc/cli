import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineSpecResource,
  PipelineSpecUpdateRequest,
} from "../generated";

export async function updatePipelineSpec({
  config,
  id,
  body,
  expand,
}: {
  config: Config;
  id: string;
  body: PipelineSpecUpdateRequest;
  expand?: boolean;
}): Promise<PipelineSpecResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.updatePipelineSpec({
    specId: id,
    pipelineSpecUpdateRequest: body,
    expand,
  });
}
