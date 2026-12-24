import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { DatasetApi } from "../generated";

export async function getDatasetDependents({
  config,
  id,
  offset,
  limit,
  sdk,
}: {
  config: Config;
  id: string;
  offset?: number;
  limit?: number;
  /** Client to use instead of one built from `config` (tests). */
  sdk?: { datasetApi: Pick<DatasetApi, "getDatasetDependents"> };
}) {
  const client = sdk ?? new ObserveRestSDK(config);
  return client.datasetApi.getDatasetDependents({ id, offset, limit });
}
