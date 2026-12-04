import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

export async function deleteMonitorAction({
  config,
  id,
  force,
}: {
  config: Config;
  id: string;
  force?: boolean;
}): Promise<void> {
  const sdk = new ObserveRestSDK(config);
  await sdk.monitorActionApi.deleteMonitorAction({ id, force });
}
