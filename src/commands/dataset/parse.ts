import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type DatasetChangeImpact,
  type DatasetCreateRequest,
  type DatasetDefinitionInput,
  DatasetDefinitionType,
  type DatasetInputBindingInput,
  DatasetInputRole,
  type DatasetRef,
  DatasetStorage,
  type DatasetUpdateRequest,
  type OpalVersion,
} from "../../rest/generated";
import { parseJsonFile } from "../../lib/parsers";
import { buildObjectTags, type ObjectTags } from "../source-dataset/parse";
import { validateDatasetId } from "./correlation-tag/parse";

/** Stage id used when --stage-id is not given. */
export const DEFAULT_STAGE_ID = "stage";

/** Reads `--file`: `-` is stdin, anything else a path (already resolved). */
export type ReadFile = (path: string) => string;

export function readFileOrStdin(path: string): string {
  return path === "-" ? readFileSync(0, "utf-8") : readFileSync(path, "utf-8");
}

/**
 * Parse one `--input name=datasetId`: split on the first `=`. A leading `@`
 * on the name is dropped, since OPAL refers to the input as `@name`.
 */
export function parseInputBinding(value: string): DatasetInputBindingInput {
  const eq = value.indexOf("=");
  const rawName = eq >= 0 ? value.slice(0, eq) : "";
  const inputName = rawName.startsWith("@") ? rawName.slice(1) : rawName;
  if (inputName === "" || /\s/.test(inputName)) {
    throw new Error(
      `Invalid input "${value}". Use name=datasetId, such as logs=41000001, and refer to it in OPAL as @name.`,
    );
  }
  const id = value.slice(eq + 1);
  validateDatasetId(id);
  return {
    inputName,
    inputRole: DatasetInputRole.Data,
    dataset: { id },
  };
}

function checkDistinctInputs(inputs: DatasetInputBindingInput[]): void {
  const seen = new Set<string>();
  for (const { inputName } of inputs) {
    if (seen.has(inputName)) {
      throw new Error(`--input names ${inputName} more than once`);
    }
    seen.add(inputName);
  }
}

/**
 * Read and parse `--file`. `-` reads standard input; any other value is a
 * path relative to the working directory. The content must be one JSON object.
 */
export function readJsonInput({
  file,
  readFile = readFileOrStdin,
}: {
  file: string;
  readFile?: ReadFile;
}): Record<string, unknown> {
  const raw = readFile(file === "-" ? "-" : resolve(file));
  const parsed = parseJsonFile<unknown>(raw, "--file");
  if (!isPlainObject(parsed)) {
    throw new Error("--file must contain a JSON object.");
  }
  return parsed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Flags that build a one-stage OPAL definition. */
interface DefinitionFlags {
  opal?: string;
  input?: DatasetInputBindingInput[];
  stageId?: string;
  opalVersion?: OpalVersion;
}

interface DryRunFlags {
  dryRun?: boolean;
  computeDiscardedData?: boolean;
}

export interface CreateBodyFlags extends DefinitionFlags, DryRunFlags {
  file?: string;
  label?: string;
  description?: string;
  icon?: string;
  objectTag?: ObjectTags[];
}

export interface UpdateBodyFlags extends DefinitionFlags, DryRunFlags {
  file?: string;
  label?: string;
  description?: string;
  clearDescription?: boolean;
  icon?: string;
  clearIcon?: boolean;
  objectTag?: ObjectTags[];
  clearObjectTags?: boolean;
}

const DEFINITION_FLAGS = {
  opal: "--opal",
  input: "--input",
  stageId: "--stage-id",
  opalVersion: "--opal-version",
} as const;

const CREATE_BODY_FLAGS = {
  label: "--label",
  description: "--description",
  icon: "--icon",
  objectTag: "--object-tag",
  ...DEFINITION_FLAGS,
} as const;

const UPDATE_BODY_FLAGS = {
  label: "--label",
  description: "--description",
  clearDescription: "--clear-description",
  icon: "--icon",
  clearIcon: "--clear-icon",
  objectTag: "--object-tag",
  clearObjectTags: "--clear-object-tags",
  ...DEFINITION_FLAGS,
} as const;

/** The flag names in `names` that were passed (a false boolean counts as absent). */
function passedFlags<F extends object>({
  flags,
  names,
}: {
  flags: F;
  names: Partial<Record<keyof F, string>>;
}): string[] {
  return Object.entries(names)
    .filter(([key]) => {
      const value: unknown = flags[key as keyof F];
      return value !== undefined && value !== false;
    })
    .map(([, name]) => name as string);
}

function checkDryRunFlags(flags: DryRunFlags): void {
  // The server ignores it without a dry run; say so instead of spending a write.
  if (flags.computeDiscardedData && !flags.dryRun) {
    throw new Error("--compute-discarded-data requires --dry-run");
  }
}

function checkFileExclusive({
  file,
  passed,
}: {
  file: string | undefined;
  passed: string[];
}): void {
  if (file !== undefined && passed.length > 0) {
    throw new Error(
      `--file already contains the request, so it cannot be combined with ${passed.join(", ")}. Use one or the other.`,
    );
  }
}

function checkKnownFields({
  parsed,
  allowed,
  hint,
}: {
  parsed: Record<string, unknown>;
  allowed: readonly string[];
  hint: string;
}): void {
  const unknown = Object.keys(parsed).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new Error(
      `--file has fields the request does not accept: ${unknown.join(", ")}. Allowed: ${allowed.join(", ")}. ${hint}`,
    );
  }
}

const VIEW_OUTPUT_HINT =
  "Output of `observe dataset view --json` has read-only fields and is not a request body.";

function buildDefinition(
  flags: DefinitionFlags & { opal: string },
): DatasetDefinitionInput {
  const inputs = flags.input ?? [];
  checkDistinctInputs(inputs);
  const stageId = flags.stageId ?? DEFAULT_STAGE_ID;
  return {
    type: DatasetDefinitionType.Opal,
    opal: {
      ...(flags.opalVersion !== undefined && {
        opalVersion: flags.opalVersion,
      }),
      outputStage: stageId,
      // The API takes the whole source as one element, newlines included.
      stages: [{ id: stageId, pipeline: [flags.opal], inputs }],
    },
  };
}

const CREATE_FILE_FIELDS = [
  "label",
  "description",
  "icon",
  "objectTags",
  "definition",
  "storage",
  "iceberg",
] as const;

function createBodyFromFile(
  parsed: Record<string, unknown>,
): DatasetCreateRequest {
  checkKnownFields({
    parsed,
    allowed: CREATE_FILE_FIELDS,
    hint: VIEW_OUTPUT_HINT,
  });
  if (typeof parsed.label !== "string" || parsed.label.trim() === "") {
    throw new Error('--file must contain a "label" (non-empty string).');
  }
  if (!isPlainObject(parsed.definition)) {
    throw new Error('--file must contain a "definition" object.');
  }
  const iceberg = parsed.iceberg ?? null;
  if (parsed.storage === DatasetStorage.Iceberg) {
    if (
      !isPlainObject(iceberg) ||
      typeof iceberg.storageIntegrationId !== "string"
    ) {
      throw new Error(
        '--file sets "storage": "Iceberg", which needs "iceberg": {"storageIntegrationId": "..."}.',
      );
    }
  } else if (iceberg !== null) {
    throw new Error('--file sets "iceberg", which needs "storage": "Iceberg".');
  }
  // Field types are checked by the server, whose messages name the field.
  return parsed as unknown as DatasetCreateRequest;
}

/**
 * Build the create request from `--file` or from flags (never both). Flags
 * describe a one-stage OPAL dataset; multi-stage pipelines, UI state and
 * Iceberg storage need `--file`.
 */
export function buildCreateBody({
  flags,
  readFile,
}: {
  flags: CreateBodyFlags;
  readFile?: ReadFile;
}): DatasetCreateRequest {
  checkDryRunFlags(flags);
  checkFileExclusive({
    file: flags.file,
    passed: passedFlags({ flags, names: CREATE_BODY_FLAGS }),
  });
  if (flags.file !== undefined) {
    return createBodyFromFile(readJsonInput({ file: flags.file, readFile }));
  }

  const { label, opal } = flags;
  if (label === undefined) {
    throw new Error("--label is required (or pass the request with --file)");
  }
  if (opal === undefined) {
    throw new Error("--opal is required (or pass the request with --file)");
  }
  const body: DatasetCreateRequest = {
    label,
    definition: buildDefinition({ ...flags, opal }),
  };
  if (flags.description !== undefined) body.description = flags.description;
  if (flags.icon !== undefined) body.icon = flags.icon;
  if (flags.objectTag !== undefined) {
    body.objectTags = buildObjectTags(flags.objectTag);
  }
  return body;
}

const UPDATE_FILE_FIELDS = [
  "label",
  "description",
  "icon",
  "objectTags",
  "definition",
] as const;

/** Fields a merge patch may set to null; null on any other field is rejected. */
const NULLABLE_UPDATE_FIELDS: readonly string[] = ["description", "icon"];

function updateBodyFromFile(
  parsed: Record<string, unknown>,
): DatasetUpdateRequest {
  const immutable = ["storage", "iceberg"].filter((key) =>
    Object.hasOwn(parsed, key),
  );
  if (immutable.length > 0) {
    throw new Error(
      `--file sets ${immutable.join(" and ")}, which cannot be changed after a dataset is created. Remove ${immutable.length > 1 ? "them" : "it"} from the patch.`,
    );
  }
  checkKnownFields({
    parsed,
    allowed: UPDATE_FILE_FIELDS,
    hint: `The file is a JSON Merge Patch. ${VIEW_OUTPUT_HINT}`,
  });
  for (const [key, value] of Object.entries(parsed)) {
    if (value === null && !NULLABLE_UPDATE_FIELDS.includes(key)) {
      throw new Error(
        `--file sets "${key}" to null, which the API rejects. Omit the field to leave it unchanged.`,
      );
    }
  }
  if (
    Object.hasOwn(parsed, "definition") &&
    !isPlainObject(parsed.definition)
  ) {
    throw new Error('--file "definition" must be an object.');
  }
  if (Object.keys(parsed).length === 0) {
    throw new Error(
      `--file contains no fields to update. Patchable: ${UPDATE_FILE_FIELDS.join(", ")}.`,
    );
  }
  // Field types are checked by the server, whose messages name the field.
  return parsed;
}

function exclusive({
  value,
  clear,
  names,
}: {
  value: unknown;
  clear: boolean | undefined;
  names: string;
}): void {
  if (value !== undefined && clear) {
    throw new Error(`${names} cannot be used together`);
  }
}

/**
 * Build the JSON Merge Patch from `--file` or from flags (never both). Only
 * what was passed is sent; `--clear-*` sends `null` (or `{}` for object tags,
 * which reject `null`). The definition flags send a whole new definition,
 * because `stages` replaces the stored pipeline.
 */
export function buildUpdateBody({
  flags,
  readFile,
}: {
  flags: UpdateBodyFlags;
  readFile?: ReadFile;
}): DatasetUpdateRequest {
  checkDryRunFlags(flags);
  checkFileExclusive({
    file: flags.file,
    passed: passedFlags({ flags, names: UPDATE_BODY_FLAGS }),
  });
  if (flags.file !== undefined) {
    return updateBodyFromFile(readJsonInput({ file: flags.file, readFile }));
  }

  exclusive({
    value: flags.description,
    clear: flags.clearDescription,
    names: "--description and --clear-description",
  });
  exclusive({
    value: flags.icon,
    clear: flags.clearIcon,
    names: "--icon and --clear-icon",
  });
  exclusive({
    value: flags.objectTag,
    clear: flags.clearObjectTags,
    names: "--object-tag and --clear-object-tags",
  });
  const { opal } = flags;
  const definitionFlags = passedFlags({ flags, names: DEFINITION_FLAGS });
  if (opal === undefined && definitionFlags.length > 0) {
    throw new Error(
      `${definitionFlags.join(", ")} ${definitionFlags.length > 1 ? "need" : "needs"} --opal: a definition update replaces the whole pipeline, so pass all of its OPAL.`,
    );
  }

  const body: DatasetUpdateRequest = {};
  if (flags.label !== undefined) body.label = flags.label;
  if (flags.description !== undefined) body.description = flags.description;
  if (flags.clearDescription) body.description = null;
  if (flags.icon !== undefined) body.icon = flags.icon;
  if (flags.clearIcon) body.icon = null;
  if (flags.objectTag !== undefined) {
    body.objectTags = buildObjectTags(flags.objectTag);
  }
  if (flags.clearObjectTags) body.objectTags = {};
  if (opal !== undefined) body.definition = buildDefinition({ ...flags, opal });

  if (Object.keys(body).length === 0) {
    throw new Error(
      "Nothing to update. Pass --file, or at least one of --label, --description, --icon, --object-tag, --opal, or a --clear-* flag.",
    );
  }
  return body;
}

/** Most datasets a change impact lists before summarizing the rest. */
export const IMPACT_LIST_LIMIT = 20;

// A dry-run create names the new dataset "0"; so does a redacted dependency error.
const PLACEHOLDER_ID = "0";

function describeRef(ref: DatasetRef): string {
  const label = ref.record?.label;
  return label ? `${label} (${ref.id})` : ref.id;
}

function capped<T>({
  items,
  limit,
  line,
}: {
  items: T[];
  limit: number;
  line: (item: T) => string;
}): string[] {
  const lines = items.slice(0, limit).map((item) => `  ${line(item)}`);
  if (items.length > limit) {
    lines.push(`  ... and ${items.length - limit} more`);
  }
  return lines;
}

function formatBytes(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(1)} ${units[unit]}`;
}

/**
 * Human-readable lines for a create, update or delete impact. Empty when
 * there is nothing to report.
 */
export function formatChangeImpact({
  impact,
  limit = IMPACT_LIST_LIMIT,
}: {
  impact: DatasetChangeImpact;
  limit?: number;
}): string[] {
  const lines: string[] = [];
  const { affectedDatasets, dependencyErrors, discardedData } = impact;

  if (affectedDatasets.length > 0) {
    lines.push(`Affected datasets (${affectedDatasets.length}):`);
    lines.push(
      ...capped({
        items: affectedDatasets,
        limit,
        line: (ref) =>
          ref.id === PLACEHOLDER_ID && ref.record === undefined
            ? "(new dataset)"
            : describeRef(ref),
      }),
    );
  }

  if (dependencyErrors.length > 0) {
    lines.push(
      `Datasets that stop compiling (${dependencyErrors.length}); this does not block the change:`,
    );
    lines.push(
      ...capped({
        items: dependencyErrors,
        limit,
        line: (error) => {
          if (error.dataset.id === PLACEHOLDER_ID) {
            return "A dataset you cannot view";
          }
          const existing = error.hasExistingError ? " (already failing)" : "";
          return `${describeRef(error.dataset)}: ${error.message}${existing}`;
        },
      }),
    );
  }

  if (discardedData != null) {
    if (discardedData.length === 0) {
      lines.push("No existing data would be discarded.");
    } else {
      lines.push(`Data that would be discarded (${discardedData.length}):`);
      lines.push(
        ...capped({
          items: discardedData,
          limit,
          line: (m) => {
            const size = m.size == null ? "unknown size" : formatBytes(m.size);
            const windows = m.windows
              .map((w) => `${w.startTime} to ${w.endTime}`)
              .join(", ");
            return `${describeRef(m.dataset)}: ${size}${windows ? `, ${windows}` : ""}`;
          },
        }),
      );
    }
  }

  return lines;
}
