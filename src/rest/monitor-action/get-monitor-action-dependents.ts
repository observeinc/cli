import type { Config } from "../../lib/config";
import type {
  MonitorActionApiGetMonitorActionDependentsRequest,
  MonitorActionDependentsResponse,
} from "../generated";
import { ObserveRestSDK } from "../client";

export async function getMonitorActionDependents({
  config,
  ...params
}: {
  config: Config;
} & MonitorActionApiGetMonitorActionDependentsRequest): Promise<MonitorActionDependentsResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.monitorActionApi.getMonitorActionDependents(params);
}
