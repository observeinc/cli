import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  MonitorApiListMonitorsRequest,
  MonitorListItem,
} from "../generated";
import { requireVersionedApi } from "./versioned";

export async function listMonitors({
  config,
  ...params
}: {
  config: Config;
} & Omit<MonitorApiListMonitorsRequest, "observeApiVersion">): Promise<
  MonitorListItem[]
> {
  const sdk = new ObserveRestSDK(config);
  const response = await requireVersionedApi(() =>
    sdk.monitorApi.listMonitors({ ...params, observeApiVersion: "2026-08-04" }),
  );
  return response.monitors;
}
