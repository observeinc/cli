import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { MonitorApi, MonitorUpdateRequest } from "../generated";
import { MONITOR_API_VERSION, requireVersionedApi } from "./versioned";

export interface UpdateMonitorSdk {
  monitorApi: Pick<MonitorApi, "updateMonitor">;
}

/**
 * Patch a monitor with a JSON merge patch. `***REDACTED***` values in the
 * patch are sent as they are: the server keeps the stored value behind a
 * masked one.
 */
export async function updateMonitor({
  config,
  id,
  patch,
  sdk,
}: {
  config: Config;
  id: number;
  patch: Record<string, unknown>;
  sdk?: UpdateMonitorSdk;
}): Promise<void> {
  const client = sdk ?? new ObserveRestSDK(config);
  await requireVersionedApi(() =>
    client.monitorApi.updateMonitor({
      id: String(id),
      monitorUpdateRequest: patch as unknown as MonitorUpdateRequest,
      observeApiVersion: MONITOR_API_VERSION,
    }),
  );
}
