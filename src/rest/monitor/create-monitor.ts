import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  MonitorApi,
  MonitorCreateRequest,
  MonitorResource,
} from "../generated";
import { MONITOR_API_VERSION, requireVersionedApi } from "./versioned";

export interface CreateMonitorSdk {
  monitorApi: Pick<MonitorApi, "createMonitor">;
}

export async function createMonitor({
  config,
  monitor,
  sdk,
}: {
  config: Config;
  monitor: Record<string, unknown>;
  sdk?: CreateMonitorSdk;
}): Promise<MonitorResource> {
  const client = sdk ?? new ObserveRestSDK(config);
  return requireVersionedApi(() =>
    client.monitorApi.createMonitor({
      monitorCreateRequest: monitor as unknown as MonitorCreateRequest,
      observeApiVersion: MONITOR_API_VERSION,
    }),
  );
}
