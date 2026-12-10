import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import { type MonitorApi, ResponseError } from "../generated";
import type { Monitor } from "./types";
import {
  MONITOR_API_VERSION,
  type AnyMonitor,
  withLegacyFallback,
} from "./versioned";

/** Fields GET /v1/monitors/{id} returns that a generated client may drop. */
const MONITOR_GET_PRESERVE_KEYS = [
  "actionRules",
  "health",
  "effectiveScheduling",
] as const;

/**
 * Copy actionRules, health, and effectiveScheduling from the raw GET body
 * onto the typed monitor when the API returned them.
 *
 * In this tree, codegen sets withoutRuntimeChecks: true, so getMonitorRaw
 * returns JSONApiResponse with the default identity transformer: value()
 * is `(json) => json` and there is no per-model FromJSON. The copy then
 * writes values parsed already has, and `--json` is unchanged. The helper
 * is the guard for a generated client that drops those keys; it is a
 * no-op when the body is already complete. Remove this once a regenerated
 * client is shown to keep actionRules, health, and effectiveScheduling.
 */
export function preserveMonitorGetFields(
  parsed: Monitor,
  rawBody: Record<string, unknown>,
): Monitor {
  const out: Monitor = { ...parsed };
  for (const key of MONITOR_GET_PRESERVE_KEYS) {
    if (Object.hasOwn(rawBody, key) && rawBody[key] !== undefined) {
      (out as unknown as Record<string, unknown>)[key] = rawBody[key];
    }
  }
  return out;
}

export interface GetMonitorSdk {
  monitorApi: Pick<MonitorApi, "getMonitor" | "getMonitorRaw">;
}

/**
 * Get one monitor: the native `MonitorResource` when the account has the
 * versioned API, the legacy `Monitor` body otherwise. Null when it is not found.
 */
export async function getMonitor({
  config,
  id,
  sdk,
}: {
  config: Config;
  id: number;
  sdk?: GetMonitorSdk;
}): Promise<AnyMonitor | null> {
  const client = sdk ?? new ObserveRestSDK(config);
  try {
    return await withLegacyFallback<AnyMonitor>(
      () =>
        client.monitorApi.getMonitor({
          id: String(id),
          observeApiVersion: MONITOR_API_VERSION,
        }),
      () => getLegacyMonitor(client, id),
    );
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      return null;
    }
    throw error;
  }
}

async function getLegacyMonitor(
  client: GetMonitorSdk,
  id: number,
): Promise<Monitor> {
  // No Observe-Api-Version header, so the body is `Monitor`, not the
  // generated MonitorResource it is typed as.
  const response = await client.monitorApi.getMonitorRaw({ id: String(id) });
  // Clone first: JSONApiResponse.value() calls raw.json() and consumes the body.
  const rawBody: unknown = await response.raw.clone().json();
  const parsed = (await response.value()) as unknown as Monitor;
  if (
    rawBody !== null &&
    typeof rawBody === "object" &&
    !Array.isArray(rawBody)
  ) {
    return preserveMonitorGetFields(parsed, rawBody as Record<string, unknown>);
  }
  return parsed;
}
