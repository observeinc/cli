import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineBindingCreateRequest,
  PipelineBindingResource,
} from "../generated";
import type { PipelineBindingCreateBody } from "./pipeline-binding-body";

export async function createPipelineBinding({
  config,
  body,
  expand,
}: {
  config: Config;
  body: PipelineBindingCreateBody;
  expand?: boolean;
}): Promise<PipelineBindingResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.createPipelineBinding({
    pipelineBindingCreateRequest:
      body as unknown as PipelineBindingCreateRequest,
    expand,
  });
}
