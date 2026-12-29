import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineSpecVersionCreateRequest,
  PipelineSpecVersionResource,
} from "../generated";
import { readExact } from "./exact-json";

export async function createPipelineVersion({
  config,
  specId,
  body,
  expand,
}: {
  config: Config;
  specId: string;
  body: PipelineSpecVersionCreateRequest;
  expand?: boolean;
}): Promise<PipelineSpecVersionResource> {
  const sdk = new ObserveRestSDK(config);
  return readExact(
    await sdk.ingestPipelinesApi.createPipelineSpecVersionRaw({
      specId,
      pipelineSpecVersionCreateRequest: body,
      expand,
    }),
  );
}
