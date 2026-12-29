import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

/** Deletes a reference table and its dataset via `DELETE /v1/referencetables/{id}`. */
export async function deleteReferenceTable({
  config,
  id,
}: {
  config: Config;
  id: string;
}) {
  const sdk = new ObserveRestSDK(config);
  await sdk.referenceTablesApi.deleteReferenceTable({ id });
}
