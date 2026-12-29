import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  MonitorApiPreviewMonitorRequest,
  MonitorPreviewResponse,
} from "../generated";

/** POST /v1/monitors/preview: evaluates a definition over a window and saves nothing. */
export async function previewMonitor({
  config,
  ...params
}: {
  config: Config;
} & MonitorApiPreviewMonitorRequest): Promise<MonitorPreviewResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.monitorApi.previewMonitor(params);
}
