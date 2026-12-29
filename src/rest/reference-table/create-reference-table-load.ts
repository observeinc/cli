import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  ReferenceTablesApi,
  ReferenceTablesLoadRequest,
} from "../generated";
import { parseLoad } from "./load";

/** Starts a load via `POST /v1/referencetable-loads`; it answers `Pending`. */
export async function createReferenceTableLoad({
  config,
  body,
  referenceTablesApi,
}: {
  config: Config;
  body: ReferenceTablesLoadRequest;
  /** Inject a configured API (tests pass one with a stub `fetchApi`). */
  referenceTablesApi?: ReferenceTablesApi;
}) {
  const api =
    referenceTablesApi ?? new ObserveRestSDK(config).referenceTablesApi;
  return parseLoad(
    await api.createReferenceTableLoad({ referenceTablesLoadRequest: body }),
  );
}
