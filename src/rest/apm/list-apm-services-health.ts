import type { Config } from "../../lib/config";
import type {
  APMApiListApmServicesHealthRequest,
  ApmServicesHealthListResponse,
} from "../generated";
import { ObserveRestSDK } from "../client";

export async function listApmServicesHealth({
  config,
  ...params
}: {
  config: Config;
} & APMApiListApmServicesHealthRequest): Promise<ApmServicesHealthListResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.apmApi.listApmServicesHealth(params);
}
