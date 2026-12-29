import type { Config } from "../../lib/config";
import type { DropFiltersApiValidateIngestFilterExpressionRequest } from "../generated";
import { ObserveRestSDK } from "../client";

export async function validateIngestFilter({
  config,
  ...params
}: { config: Config } & DropFiltersApiValidateIngestFilterExpressionRequest) {
  const sdk = new ObserveRestSDK(config);
  return sdk.dropFiltersApi.validateIngestFilterExpression(params);
}
