import { parseMonitorId } from "../../../lib/parsers";

/** Shared action IDs are int64 strings, like monitor IDs. */
export function parseActionId(value: string): string {
  try {
    return String(parseMonitorId(value));
  } catch {
    throw new Error(
      `Invalid monitor action ID: "${value}". Must be a positive integer.`,
    );
  }
}
