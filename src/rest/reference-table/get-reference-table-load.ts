import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { ReferenceTablesApi } from "../generated";
import { parseLoad } from "./load";

/**
 * Reads a load via `GET /v1/referencetable-loads/{loadId}`. With
 * `waitSeconds` (at most `MAX_WAIT_SECONDS`) the server answers once the load
 * is final or that many seconds have passed.
 */
export async function getReferenceTableLoad({
  config,
  loadId,
  waitSeconds,
  referenceTablesApi,
}: {
  config: Config;
  loadId: string;
  waitSeconds?: number;
  /** Inject a configured API (tests pass one with a stub `fetchApi`). */
  referenceTablesApi?: ReferenceTablesApi;
}) {
  const api =
    referenceTablesApi ?? new ObserveRestSDK(config).referenceTablesApi;
  return parseLoad(await api.getReferenceTableLoad({ loadId, waitSeconds }));
}

/** The longest the server holds `GET /v1/referencetable-loads/{loadId}`. */
export const MAX_WAIT_SECONDS = 30;
