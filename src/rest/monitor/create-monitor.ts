import { isFeatureGateError } from "../../lib/format-error";
import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { MonitorApi, MonitorCreateRequest } from "../generated";
import {
  MONITOR_API_VERSION,
  VersionedNotEnabledError,
  isLegacyBody,
  type AnyMonitor,
} from "./versioned";

export interface CreateMonitorSdk {
  monitorApi: Pick<MonitorApi, "createMonitor">;
}

/**
 * Create a monitor. The body's shape picks the request: a legacy body
 * (`definition`, `actionRules`) goes without a version header and works on
 * every account; any other body is a `MonitorCreateRequest`, sent with
 * `Observe-Api-Version`. A versioned body cannot be converted, so a 403 from
 * an account without the versioned API is reported, not retried.
 */
export async function createMonitor({
  config,
  monitor,
  sdk,
}: {
  config: Config;
  monitor: Record<string, unknown>;
  sdk?: CreateMonitorSdk;
}): Promise<AnyMonitor> {
  const client = sdk ?? new ObserveRestSDK(config);
  const body = monitor as unknown as MonitorCreateRequest;
  if (isLegacyBody(monitor)) {
    // No version header: the 201 body is the legacy `Monitor`, not the
    // generated `MonitorResource` the client is typed for.
    const created = await client.monitorApi.createMonitor({
      monitorCreateRequest: body,
    });
    return created;
  }
  try {
    return await client.monitorApi.createMonitor({
      monitorCreateRequest: body,
      observeApiVersion: MONITOR_API_VERSION,
    });
  } catch (err) {
    if (await isFeatureGateError(err)) throw new VersionedNotEnabledError();
    throw err;
  }
}
