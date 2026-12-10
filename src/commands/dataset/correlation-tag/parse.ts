import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type {
  DatasetCorrelationTagRow,
  DatasetCorrelationTagsRead,
} from "../../../rest/dataset/list-dataset-correlation-tags";

// The server counts the limit in UTF-8 bytes, not characters.
const MAX_TAG_BYTES = 127;

export const PATH_SYNTAX = [
  "Inside an object or variant field, --path a.b selects key b under key a.",
  "Quote a key that contains a dot: --path '\"service.name\"'.",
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

export function describeMapping(row: DatasetCorrelationTagRow): string {
  return `${row.tag} on ${row.field}, path ${displayPath(row.path)}`;
}

function describeFlag(name: string, value: string): string {
  return `--${name} ${value === "" ? '""' : value}`;
}

/**
 * Finds the row `delete` may remove, or says why it must not send the DELETE.
 *
 * The mapping id is opaque: the server computes it and may change its format,
 * so the row comes from the read, never from decoding the id. Each of `tag`,
 * `field` and `path` that is given must match that row.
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
  tag?: string;
  field?: string;
  path?: string;
}): { row: DatasetCorrelationTagRow } | { refusal: string } {
  if (read.idsMissing) return { refusal: FEATURE_NOT_ENABLED_MESSAGE };
  const row = read.correlationTags.find((r) => r.id === mappingId);
  if (row === undefined) {
    // With no mappings at all, the read cannot show whether the write API is on.
    if (read.correlationTags.length === 0) {
      return {
        refusal: `Dataset ${datasetId} has no correlation tags, so it has no mapping with id ${mappingId}. Check the dataset id. If the correlation tag write API is off for this customer, create and delete also fail.`,
      };
    }
    return {
      refusal: `Dataset ${datasetId} has no mapping with id ${mappingId}. It may be gone already. Run list again.`,
    };
  }
  // An id copied from the wrong row would otherwise delete a mapping the user
  // did not mean to remove.
  const mismatches = [
    tag !== undefined && tag !== row.tag && describeFlag("tag", tag),
    field !== undefined && field !== row.field && describeFlag("field", field),
    path !== undefined && path !== row.path && describeFlag("path", path),
  ].filter((m): m is string => m !== false);
  if (mismatches.length > 0) {
    return {
      refusal: `Mapping ${mappingId} names tag ${row.tag} on field ${row.field}, path ${displayPath(row.path)}. That does not match ${mismatches.join(", ")}. Nothing was deleted.`,
    };
  }
  if (row.inherited && row.origin !== undefined) {
    return {
      refusal: `Inherited from dataset ${describeOrigin(row.origin)}. ${INHERITED_REFUSAL}`,
    };
  }
  if (row.discoveryRuleAlias !== undefined) {
    return {
      refusal: `Discovery rule "${row.discoveryRuleAlias}" ${RULE_MANAGED_REFUSAL}`,
    };
  }
  return { row };
}
