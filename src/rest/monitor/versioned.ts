import { ResponseError } from "../generated/runtime";
import type { MonitorResource } from "../generated";
import type { Monitor } from "./types";

/**
 * The `Observe-Api-Version` that selects the native monitor shapes
 * (`MonitorResource`, `MonitorCreateRequest`, `MonitorUpdateRequest`) for get,
 * create, update and delete. The server answers 403 until the account has it.
 */
export const MONITOR_API_VERSION = "2026-10-06";

/** What `monitor view` and friends can receive, depending on the account. */
export type AnyMonitor = MonitorResource | Monitor;

/** True for the legacy body, which wraps the query in `definition`. */
export function isLegacyMonitor(monitor: AnyMonitor): monitor is Monitor {
  return "definition" in monitor;
}

/**
 * True when a request body is the legacy shape. `definition` and
 * `actionRules` exist only there; every other key is in the versioned shape
 * or shared by both.
 */
export function isLegacyBody(body: Record<string, unknown>): boolean {
  return "definition" in body || "actionRules" in body;
}

/** Keys both shapes accept, so a body with only these can go either way. */
const SHARED_KEYS = new Set(["name", "description", "disabled", "ruleKind"]);

export function isVersionedOnlyBody(body: Record<string, unknown>): boolean {
  return Object.keys(body).some((key) => !SHARED_KEYS.has(key));
}

export function isForbidden(err: unknown): boolean {
  return err instanceof ResponseError && err.response.status === 403;
}

/**
 * Run the versioned request; on 403 (the account does not have the versioned
 * shapes yet) run the legacy one instead, as `monitor list` does. The legacy
 * request then reports any real permission error itself.
 */
export async function withLegacyFallback<T>(
  versioned: () => Promise<T>,
  legacy: () => Promise<T>,
): Promise<T> {
  try {
    return await versioned();
  } catch (err) {
    if (!isForbidden(err)) throw err;
    return legacy();
  }
}

export const VERSIONED_NOT_ENABLED_MESSAGE =
  "The versioned monitor API is not enabled for this account, and the file uses its shape. Use the legacy shape (ruleKind, definition, actionRules) or ask Observe to enable it.";

/** Thrown when a body only the versioned API accepts meets a 403 gate. */
export class VersionedNotEnabledError extends Error {
  constructor() {
    super(VERSIONED_NOT_ENABLED_MESSAGE);
    this.name = "VersionedNotEnabledError";
  }
}
