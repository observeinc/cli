import type { Config } from "../../lib/config";
import type {
  APMApiListApmServiceMonitorsRequest,
  ApmServiceMonitorsListResponse,
} from "../generated";
import { ObserveRestSDK } from "../client";

export async function listApmServiceMonitors({
  config,
  ...params
}: {
  config: Config;
} & APMApiListApmServiceMonitorsRequest): Promise<ApmServiceMonitorsListResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.apmApi.listApmServiceMonitors(params);
}
