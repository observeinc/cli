import { isFeatureGateError } from "../../lib/format-error";
import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { MonitorApi, MonitorUpdateRequest } from "../generated";
import type { MonitorV2PatchRequest } from "./types";
import {
  MONITOR_API_VERSION,
  VersionedNotEnabledError,
  isLegacyBody,
  isVersionedOnlyBody,
} from "./versioned";

export interface UpdateMonitorSdk {
  monitorApi: Pick<MonitorApi, "updateMonitor">;
}

/**
 * Patch a monitor. The patch's shape picks the request, as for create: a
 * legacy patch goes without a version header; a versioned one is a JSON merge
 * patch sent with `Observe-Api-Version`. A patch of keys both shapes share
 * (`name`, `description`, `disabled`, `ruleKind`) tries the versioned request
 * first and falls back to the legacy one when the feature gate is closed.
 *
 * `***REDACTED***` values in the patch are sent as they are: the server keeps
 * the stored value behind a masked one.
 */
export async function updateMonitor({
  config,
  id,
  patch,
  sdk,
}: {
  config: Config;
  id: number;
  patch: MonitorV2PatchRequest | Record<string, unknown>;
  sdk?: UpdateMonitorSdk;
}): Promise<void> {
  const client = sdk ?? new ObserveRestSDK(config);
  const send = (observeApiVersion?: string) =>
    client.monitorApi.updateMonitor({
      id: String(id),
      // A legacy patch is not a MonitorUpdateRequest; the client forwards the
      // body untouched either way.
      monitorUpdateRequest: patch as unknown as MonitorUpdateRequest,
      observeApiVersion,
    });

  if (isLegacyBody(patch as Record<string, unknown>)) {
    await send();
    return;
  }
  try {
    await send(MONITOR_API_VERSION);
  } catch (err) {
    if (!(await isFeatureGateError(err))) throw err;
    if (isVersionedOnlyBody(patch as Record<string, unknown>))
      throw new VersionedNotEnabledError();
    await send();
  }
}
