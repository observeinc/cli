import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";

/**
 * Lists reference tables via `GET /v1/referencetables`. `name` matches as a
 * substring; `limit` is capped at 1000 by the server.
 */
export async function listReferenceTables({
  config,
  name,
  limit,
  offset,
}: {
  config: Config;
  name?: string;
  limit?: number;
  offset?: number;
}) {
  const sdk = new ObserveRestSDK(config);
  return sdk.referenceTablesApi.queryReferenceTables({ name, limit, offset });
}
