import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineBindingResource,
  PipelineBindingUpdateRequest,
} from "../generated";
import type { PipelineBindingUpdateBody } from "./pipeline-binding-body";

export async function updatePipelineBinding({
  config,
  id,
  body,
  expand,
}: {
  config: Config;
  id: string;
  body: PipelineBindingUpdateBody;
  expand?: boolean;
}): Promise<PipelineBindingResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.updatePipelineBinding({
    bindingId: id,
    pipelineBindingUpdateRequest:
      body as unknown as PipelineBindingUpdateRequest,
    expand,
  });
}
