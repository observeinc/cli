import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

export async function getIngestToken({
  config,
  id,
  expand = true,
}: {
  config: Config;
  id: string;
  expand?: boolean;
}) {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestTokensApi.getIngestToken({ id, expand });
}
