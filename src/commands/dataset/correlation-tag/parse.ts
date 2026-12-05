import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type {
  DatasetCorrelationTagRow,
  DatasetCorrelationTagsRead,
} from "../../../rest/dataset/list-dataset-correlation-tags";

// The server counts the limit in UTF-8 bytes, not characters.
const MAX_TAG_BYTES = 127;

export const PATH_SYNTAX = [
  "Leave --path out to tag the whole field. Inside an object or variant field,",
  "a.b selects key b under key a. Quote a key that contains a dot:",
  "--path '\"service.name\"'.",
].join("\n");

export function validateDatasetId(datasetId: string): void {
  if (!/^\d+$/.test(datasetId)) {
    throw new Error(`Dataset IDs are numeric: ${datasetId}`);
  }
}

export function validateTag(tag: string): void {
  const bytes = new TextEncoder().encode(tag).length;
  if (bytes === 0 || bytes > MAX_TAG_BYTES) {
    throw new Error(`--tag must be 1-${MAX_TAG_BYTES} bytes`);
  }
}

export function validateField(field: string): void {
  if (field === "") {
    throw new Error("--field is required");
  }
}

export function displayPath(path: string): string {
  return path === "" ? "(whole field)" : path;
}

export function describeSource(row: DatasetCorrelationTagRow): string {
  if (row.inherited === undefined) return "unknown";
  if (!row.inherited) return "own";
  if (row.origin === undefined) return "inherited";
  return `inherited from ${describeOrigin(row.origin)}`;
}

function describeOrigin(origin: { id: string; label?: string }): string {
  return origin.label ? `${origin.label} (${origin.id})` : origin.id;
}

export const INHERITED_REFUSAL =
  "Only that dataset can remove it, and removing it there changes every dataset that inherits it.";

export const RULE_MANAGED_REFUSAL =
  "manages this mapping, so the API refuses to remove it.";

export const SYSTEM_MANAGED_REFUSAL =
  "Observe created and manages this mapping; it cannot be removed.";

/**
 * Returns why `delete` must not send the DELETE, or `undefined` when it can.
 */
export function checkDeleteRow({
  read,
  datasetId,
  mappingId,
  tag,
  field,
  path,
}: {
  read: DatasetCorrelationTagsRead;
  datasetId: string;
  mappingId: string;
  tag: string;
  field: string;
  path: string;
}): string | undefined {
  if (read.idsMissing) return FEATURE_NOT_ENABLED_MESSAGE;
  const row = read.correlationTags.find((r) => r.id === mappingId);
  if (row === undefined) {
    return `Dataset ${datasetId} has no mapping with id ${mappingId}. It may be gone already. Run list again.`;
  }
  // An id copied from the wrong row would otherwise delete a mapping the user
  // did not mean to remove.
  if (row.tag !== tag || row.field !== field || row.path !== path) {
    return `Mapping ${mappingId} names tag ${row.tag} on field ${row.field}, path ${displayPath(row.path)}, not tag ${tag} on field ${field}, path ${displayPath(path)}. Nothing was deleted.`;
  }
  if (row.inherited && row.origin !== undefined) {
    return `Inherited from dataset ${describeOrigin(row.origin)}. ${INHERITED_REFUSAL}`;
  }
  if (row.discoveryRuleAlias !== undefined) {
    return `Discovery rule "${row.discoveryRuleAlias}" ${RULE_MANAGED_REFUSAL}`;
  }
  return undefined;
}
