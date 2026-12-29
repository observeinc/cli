import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { MonitorApi, MonitorResource } from "../generated";
import { MONITOR_API_VERSION, requireVersionedApi } from "./versioned";

export interface UpdateMonitorSdk {
  monitorApi: Pick<MonitorApi, "updateMonitor">;
}

/**
 * Patch a monitor with a JSON merge patch and return the updated monitor.
 * `***REDACTED***` values in the patch are sent as they are: the server keeps
 * the stored value behind a masked one.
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
}): Promise<MonitorResource> {
  const client = sdk ?? new ObserveRestSDK(config);
  const monitor = await requireVersionedApi(() =>
    client.monitorApi.updateMonitor({
      id: String(id),
      monitorUpdateRequest: patch,
      observeApiVersion: MONITOR_API_VERSION,
    }),
  );
  // Only an unversioned PATCH answers 204, so a missing body is unexpected.
  if (!monitor) {
    throw new Error(`Update API returned no monitor for ID ${id}`);
  }
  return monitor;
}
