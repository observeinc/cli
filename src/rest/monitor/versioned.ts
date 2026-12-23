import { isFeatureGateError } from "../../lib/format-error";

/**
 * The `Observe-Api-Version` that selects the native monitor shapes
 * (`MonitorResource`, `MonitorCreateRequest`, `MonitorUpdateRequest`). The
 * server answers 403 until the tenant has the versioned monitor API.
 */
export const MONITOR_API_VERSION = "2026-10-06";

export const VERSIONED_NOT_ENABLED_MESSAGE =
  "The versioned monitor API is not enabled for this tenant.";

/** Thrown when the server answers 403 because the versioned API is off. */
export class VersionedNotEnabledError extends Error {
  constructor() {
    super(VERSIONED_NOT_ENABLED_MESSAGE);
    this.name = "VersionedNotEnabledError";
  }
}

/**
 * Run a versioned request. A closed feature gate becomes
 * `VersionedNotEnabledError`; any other error, a permission 403 included, is
 * surfaced as it is.
 */
export async function requireVersionedApi<T>(
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request();
  } catch (err) {
    if (await isFeatureGateError(err)) throw new VersionedNotEnabledError();
    throw err;
  }
}
