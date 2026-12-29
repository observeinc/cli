import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineSpecCreateRequest,
  PipelineSpecResource,
} from "../generated";

export async function createPipelineSpec({
  config,
  body,
  expand,
}: {
  config: Config;
  body: PipelineSpecCreateRequest;
  expand?: boolean;
}): Promise<PipelineSpecResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.createPipelineSpec({
    pipelineSpecCreateRequest: body,
    expand,
  });
}
