import type { Config } from "../../lib/config";
import type { MonitorActionResource } from "../generated";
import { ObserveRestSDK } from "../client";

export async function getMonitorAction({
  config,
  id,
}: {
  config: Config;
  id: string;
}): Promise<MonitorActionResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.monitorActionApi.getMonitorAction({ id });
}
