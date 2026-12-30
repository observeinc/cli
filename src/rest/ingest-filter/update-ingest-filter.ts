import type { Config } from "../../lib/config";
import type { DropFiltersApiUpdateIngestFilterRequest } from "../generated";
import { ObserveRestSDK } from "../client";

export async function updateIngestFilter({
  config,
  ...params
}: { config: Config } & DropFiltersApiUpdateIngestFilterRequest) {
  const sdk = new ObserveRestSDK(config);
  return sdk.dropFiltersApi.updateIngestFilter(params);
}
