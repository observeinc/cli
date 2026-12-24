import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  DatasetApi,
  DatasetExistingDataMode,
  DatasetUpdateRequest,
} from "../generated";

export async function updateDataset({
  config,
  id,
  body,
  ifMatch,
  dryRun,
  existingData,
  computeDiscardedData,
  sdk,
}: {
  config: Config;
  id: string;
  body: DatasetUpdateRequest;
  ifMatch?: string;
  dryRun?: boolean;
  existingData?: DatasetExistingDataMode;
  computeDiscardedData?: boolean;
  /** Client to use instead of one built from `config` (tests). */
  sdk?: { datasetApi: Pick<DatasetApi, "updateDataset"> };
}) {
  const client = sdk ?? new ObserveRestSDK(config);
  return client.datasetApi.updateDataset({
    id,
    datasetUpdateRequest: body,
    ifMatch,
    dryRun,
    existingData,
    computeDiscardedData,
  });
}
