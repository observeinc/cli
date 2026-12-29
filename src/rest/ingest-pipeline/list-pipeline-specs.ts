import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  IngestPipelinesApiListPipelineSpecsRequest,
  PipelineSpecListResponse,
} from "../generated";

export async function listPipelineSpecs({
  config,
  ...params
}: IngestPipelinesApiListPipelineSpecsRequest & {
  config: Config;
}): Promise<PipelineSpecListResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.listPipelineSpecs(params);
}
