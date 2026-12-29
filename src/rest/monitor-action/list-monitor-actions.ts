import type { Config } from "../../lib/config";
import type {
  MonitorActionApiListMonitorActionsRequest,
  MonitorActionListResponse,
} from "../generated";
import { ObserveRestSDK } from "../client";

export async function listMonitorActions({
  config,
  ...params
}: {
  config: Config;
} & MonitorActionApiListMonitorActionsRequest): Promise<MonitorActionListResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.monitorActionApi.listMonitorActions(params);
}
