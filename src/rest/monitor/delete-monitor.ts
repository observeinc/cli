import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { MonitorApi } from "../generated";
import { MONITOR_API_VERSION, withLegacyFallback } from "./versioned";

export interface DeleteMonitorSdk {
  monitorApi: Pick<MonitorApi, "deleteMonitor">;
}

export async function deleteMonitor({
  config,
  id,
  sdk,
}: {
  config: Config;
  id: number;
  sdk?: DeleteMonitorSdk;
}): Promise<void> {
  const client = sdk ?? new ObserveRestSDK(config);
  await withLegacyFallback(
    () =>
      client.monitorApi.deleteMonitor({
        id: String(id),
        observeApiVersion: MONITOR_API_VERSION,
      }),
    () => client.monitorApi.deleteMonitor({ id: String(id) }),
  );
}
