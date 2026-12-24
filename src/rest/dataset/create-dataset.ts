import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { DatasetApi, DatasetCreateRequest } from "../generated";

export async function createDataset({
  config,
  body,
  dryRun,
  computeDiscardedData,
  sdk,
}: {
  config: Config;
  body: DatasetCreateRequest;
  dryRun?: boolean;
  computeDiscardedData?: boolean;
  /** Client to use instead of one built from `config` (tests). */
  sdk?: { datasetApi: Pick<DatasetApi, "createDataset"> };
}) {
  const client = sdk ?? new ObserveRestSDK(config);
  return client.datasetApi.createDataset({
    datasetCreateRequest: body,
    dryRun,
    computeDiscardedData,
  });
}
