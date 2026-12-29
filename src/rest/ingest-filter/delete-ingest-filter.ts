import type { Config } from "../../lib/config";
import type { DropFiltersApiDeleteIngestFilterRequest } from "../generated";
import { ObserveRestSDK } from "../client";

export async function deleteIngestFilter({
  config,
  ...params
}: { config: Config } & DropFiltersApiDeleteIngestFilterRequest) {
  const sdk = new ObserveRestSDK(config);
  await sdk.dropFiltersApi.deleteIngestFilter(params);
}
