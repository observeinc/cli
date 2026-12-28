import type { Config } from "../../lib/config";
import type {
  APMApiGetApmTraceLevelInvocationGraphRequest,
  ApmTraceLevelInvocationGraphResponse,
} from "../generated";
import { ObserveRestSDK } from "../client";

// The trace-level graph endpoint rejects `limit`/`offset` (the graph is returned
// in a single, non-paginated response), so the caller must never populate them.
export async function getApmTraceLevelGraph({
  config,
  ...params
}: {
  config: Config;
} & Omit<
  APMApiGetApmTraceLevelInvocationGraphRequest,
  "limit" | "offset"
>): Promise<ApmTraceLevelInvocationGraphResponse> {
  const sdk = new ObserveRestSDK(config);
  return sdk.apmApi.getApmTraceLevelInvocationGraph(params);
}
