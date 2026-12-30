import type { Config } from "../../lib/config";
import type { DropFiltersApiGetIngestFilterRequest } from "../generated";
import { ObserveRestSDK } from "../client";

export async function getIngestFilter({
  config,
  ...params
}: { config: Config } & DropFiltersApiGetIngestFilterRequest) {
  const sdk = new ObserveRestSDK(config);
  return sdk.dropFiltersApi.getIngestFilter(params);
}
