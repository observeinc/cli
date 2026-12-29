import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  IngestPipelinesApiListPipelineSpecVersionsRequest,
  PipelineSpecVersionListResponse,
} from "../generated";
import { readExact } from "./exact-json";

export async function listPipelineVersions({
  config,
  ...params
}: IngestPipelinesApiListPipelineSpecVersionsRequest & {
  config: Config;
}): Promise<PipelineSpecVersionListResponse> {
  const sdk = new ObserveRestSDK(config);
  return readExact(
    await sdk.ingestPipelinesApi.listPipelineSpecVersionsRaw(params),
  );
}
