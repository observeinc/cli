import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  IngestPipelinesApiListPipelineBindingsRequest,
  PipelineBindingListResponse,
} from "../generated";

export async function listPipelineBindings({
  config,
  ...params
}: IngestPipelinesApiListPipelineBindingsRequest & {
  config: Config;
}): Promise<PipelineBindingListResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.listPipelineBindings(params);
}
