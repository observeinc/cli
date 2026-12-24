import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

/** Creates a reference table from CSV via `POST /v1/referencetables`. */
export async function createReferenceTable({
  config,
  name,
  csv,
  primaryKey,
}: {
  config: Config;
  name: string;
  csv: string;
  primaryKey?: string[];
}) {
  const sdk = new ObserveRestSDK(config);
  return sdk.referenceTablesApi.createReferenceTable({
    metadata: { name, primaryKey },
    upload: new File([csv], `${name}.csv`, { type: "text/csv" }),
  });
}
