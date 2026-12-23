import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import {
  type MonitorApi,
  type MonitorResource,
  ResponseError,
} from "../generated";
import { MONITOR_API_VERSION, requireVersionedApi } from "./versioned";

export interface GetMonitorSdk {
  monitorApi: Pick<MonitorApi, "getMonitor">;
}

/** Get one monitor. Null when it is not found. */
export async function getMonitor({
  config,
  id,
  sdk,
}: {
  config: Config;
  id: number;
  sdk?: GetMonitorSdk;
}): Promise<MonitorResource | null> {
  const client = sdk ?? new ObserveRestSDK(config);
  try {
    return await requireVersionedApi(() =>
      client.monitorApi.getMonitor({
        id: String(id),
        observeApiVersion: MONITOR_API_VERSION,
      }),
    );
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      return null;
    }
    throw error;
  }
}
