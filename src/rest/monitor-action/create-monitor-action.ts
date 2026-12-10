import type { Config } from "../../lib/config";
import type {
  MonitorActionCreateRequest,
  MonitorActionResource,
} from "../generated";
import { ObserveRestSDK } from "../client";

export async function createMonitorAction({
  config,
  body,
}: {
  config: Config;
  body: MonitorActionCreateRequest;
}): Promise<MonitorActionResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.monitorActionApi.createMonitorAction({
    monitorActionCreateRequest: body,
  });
}
