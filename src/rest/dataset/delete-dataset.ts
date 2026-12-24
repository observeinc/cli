import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { DatasetApi } from "../generated";

/**
 * Deletes a derived dataset. The server answers 200 even for an unknown id:
 * an empty `affectedDatasets` means nothing was deleted.
 */
export async function deleteDataset({
  config,
  id,
  ifMatch,
  dryRun,
  sdk,
}: {
  config: Config;
  id: string;
  ifMatch?: string;
  dryRun?: boolean;
  /** Client to use instead of one built from `config` (tests). */
  sdk?: { datasetApi: Pick<DatasetApi, "deleteDataset"> };
}) {
  const client = sdk ?? new ObserveRestSDK(config);
  return client.datasetApi.deleteDataset({ id, ifMatch, dryRun });
}
