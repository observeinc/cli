import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { MonitorApi, MonitorUpdateRequest } from "../generated";
import type { MonitorV2PatchRequest } from "./types";
import {
  MONITOR_API_VERSION,
  VersionedNotEnabledError,
  isForbidden,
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
 * first and falls back to the legacy one on 403.
 *
 * `***REDACTED***` values in the patch are sent as they are: the server keeps
 * the stored value behind a masked one.
 */
export async function updateMonitor({
  config,
  id,
  sdk,
  ...patch
}: {
  config: Config;
  id: number;
  sdk?: UpdateMonitorSdk;
} & MonitorV2PatchRequest &
  Record<string, unknown>): Promise<void> {
  const client = sdk ?? new ObserveRestSDK(config);
  const send = (observeApiVersion?: string) =>
    client.monitorApi.updateMonitor({
      id: String(id),
      // A legacy patch is not a MonitorUpdateRequest; the client forwards the
      // body untouched either way.
      monitorUpdateRequest: patch as unknown as MonitorUpdateRequest,
      observeApiVersion,
    });

  if (isLegacyBody(patch)) {
    await send();
    return;
  }
  try {
    await send(MONITOR_API_VERSION);
  } catch (err) {
    if (!isForbidden(err)) throw err;
    if (isVersionedOnlyBody(patch)) throw new VersionedNotEnabledError();
    await send();
  }
}
