import type { Config } from "../../lib/config";
import type { DropFiltersApiCreateIngestFilterRequest } from "../generated";
import { ObserveRestSDK } from "../client";

export async function createIngestFilter({
  config,
  ...params
}: { config: Config } & DropFiltersApiCreateIngestFilterRequest) {
  const sdk = new ObserveRestSDK(config);
  return sdk.dropFiltersApi.createIngestFilter(params);
}
