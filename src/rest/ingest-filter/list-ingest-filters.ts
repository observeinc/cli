import type { Config } from "../../lib/config";
import type { DropFiltersApiListIngestFiltersRequest } from "../generated";
import { ObserveRestSDK } from "../client";

export async function listIngestFilters({
  config,
  ...params
}: { config: Config } & DropFiltersApiListIngestFiltersRequest) {
  const sdk = new ObserveRestSDK(config);
  return sdk.dropFiltersApi.listIngestFilters(params);
}
