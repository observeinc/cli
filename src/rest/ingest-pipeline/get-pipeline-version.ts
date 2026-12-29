import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { PipelineSpecVersionResource } from "../generated";
import { readExact } from "./exact-json";

export async function getPipelineVersion({
  config,
  specId,
  versionId,
  expand,
}: {
  config: Config;
  specId: string;
  versionId: string;
  expand?: boolean;
}): Promise<PipelineSpecVersionResource> {
  const sdk = new ObserveRestSDK(config);
  return readExact(
    await sdk.ingestPipelinesApi.getPipelineSpecVersionRaw({
      specId,
      versionId,
      expand,
    }),
  );
}
