import type { Config } from "../../lib/config";
import type {
  APMApiListApmServiceAlertsRequest,
  ApmServiceAlertsListResponse,
} from "../generated";
import { ObserveRestSDK } from "../client";

export async function listApmServiceAlerts({
  config,
  ...params
}: {
  config: Config;
} & APMApiListApmServiceAlertsRequest): Promise<ApmServiceAlertsListResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.apmApi.listApmServiceAlerts(params);
}
