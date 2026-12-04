import type { Config } from "../../lib/config";
import type {
  MonitorActionResource,
  MonitorActionUpdateRequest,
} from "../generated";
import { ObserveRestSDK } from "../client";

/** Sends a JSON merge patch; a masked header value keeps its stored value. */
export async function updateMonitorAction({
  config,
  id,
  body,
}: {
  config: Config;
  id: string;
  body: MonitorActionUpdateRequest;
}): Promise<MonitorActionResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.monitorActionApi.updateMonitorAction({
    id,
    monitorActionUpdateRequest: body,
  });
}
