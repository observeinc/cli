import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { DatasetExistingDataMode } from "../../rest/generated";
import type { updateDataset } from "../../rest/dataset/update-dataset";
import { update } from "./update";
import { parseInputBinding } from "./parse";
import {
  apiError,
  DATASET_ID,
  datasetStub,
  impactStub,
  loadConfigStub,
} from "./test-fixtures";

suppressAnsiColor();

const updateFn = mock<typeof updateDataset>(() =>
  Promise.resolve(datasetStub()),
);
const readFile = mock((_path: string) => "{}");
const deps = { loadConfig: loadConfigStub, updateDataset: updateFn, readFile };

const definitionFlags = {
  opal: "filter true",
  input: [parseInputBinding("logs=41000001")],
};

function rejectWith(error: Error) {
  updateFn.mockImplementation(() => Promise.reject(error));
}

describe("dataset update", () => {
  beforeEach(() => {
    updateFn.mockClear();
    updateFn.mockImplementation(() => Promise.resolve(datasetStub()));
    readFile.mockClear();
  });

  test("sends a metadata patch and leaves the query options to the server", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await update.call(context, { clearDescription: true }, DATASET_ID, deps);

    expect(getExitCode()).toBeUndefined();
    expect(updateFn.mock.calls[0]![0]).toEqual({
      config: loadConfigStub(),
      id: DATASET_ID,
      body: { description: null },
      ifMatch: undefined,
      dryRun: undefined,
      // Omitted so a metadata-only patch works without the write API flag.
      existingData: undefined,
      computeDiscardedData: undefined,
    });
    const out = stdout.join("");
    expect(out).toContain('Updated dataset 41000002 — "Logs/errors"');
    expect(out).not.toContain("Affected datasets");
  });

  test("passes the query options and If-Match through", async () => {
    const { context } = createMockContext();
    await update.call(
      context,
      {
        ...definitionFlags,
        existingData: DatasetExistingDataMode.KeepOrFail,
        dryRun: true,
        computeDiscardedData: true,
        ifMatch: "v1",
      },
      DATASET_ID,
      deps,
    );
    expect(updateFn.mock.calls[0]![0]).toMatchObject({
      ifMatch: "v1",
      dryRun: true,
      existingData: DatasetExistingDataMode.KeepOrFail,
      computeDiscardedData: true,
    });
    expect(updateFn.mock.calls[0]![0].body.definition).toBeDefined();
  });

  test("--dry-run says nothing changed and shows the impact", async () => {
    updateFn.mockImplementation(() =>
      Promise.resolve(
        datasetStub({
          changeImpact: impactStub({
            affectedDatasets: [{ id: DATASET_ID }, { id: "41000009" }],
            discardedData: [
              { dataset: { id: DATASET_ID }, size: 2048, windows: [] },
            ],
          }),
        }),
      ),
    );
    const { context, stdout } = createMockContext();
    await update.call(
      context,
      { ...definitionFlags, dryRun: true, computeDiscardedData: true },
      DATASET_ID,
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain(
      "Dry run succeeded — dataset 41000002 was not modified.",
    );
    expect(out).toContain("Affected datasets (2):");
    expect(out).toContain("  41000009");
    expect(out).toContain("  41000002: 2.0 KiB");
    expect(out).not.toContain("Updated dataset");
  });

  test.each([[{ format: "json" as const }], [{ json: true }]])(
    "%p prints only the updated dataset as JSON",
    async (output) => {
      const { context, stdout } = createMockContext();
      await update.call(context, { label: "L", ...output }, DATASET_ID, deps);
      expect(JSON.parse(stdout.join(""))).toEqual(
        JSON.parse(JSON.stringify(datasetStub())),
      );
    },
  );

  test("--file sends the patch from the file", async () => {
    readFile.mockImplementation(() => '{"icon":null}');
    const { context } = createMockContext();
    await update.call(context, { file: "patch.json" }, DATASET_ID, deps);
    expect(updateFn.mock.calls[0]![0].body).toEqual({ icon: null });
  });

  test("refuses a non-numeric id before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, { label: "L" }, "logs", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Dataset IDs are numeric: logs");
    expect(updateFn).not.toHaveBeenCalled();
  });

  test("refuses invalid flags before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, {}, DATASET_ID, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Nothing to update.");
    expect(updateFn).not.toHaveBeenCalled();
  });

  test("a 404 on a metadata patch names the dataset", async () => {
    rejectWith(apiError(404, "not_found", "not found"));
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, { label: "L" }, DATASET_ID, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toBe("✗ Dataset not found: 41000002\n");
  });

  test("a 404 with a new definition may be about an input", async () => {
    rejectWith(apiError(404, "not_found", "dataset 41000001 not found"));
    const { context, stderr } = createMockContext();
    await update.call(context, definitionFlags, DATASET_ID, deps);
    const err = stderr.join("");
    expect(err).toContain("Error: HTTP 404: dataset 41000001 not found");
    expect(err).toContain("or a dataset its new definition reads");
  });

  test.each([
    [
      409,
      "data_discard_conflict",
      "--dry-run --compute-discarded-data, without --existing-data KeepOrFail,",
    ],
    [409, "update_conflict", "It is safe to retry."],
    [400, "not_a_derived_dataset", "observe source-dataset update 41000002"],
  ])("%d %s gets a hint", async (status, type, hint) => {
    rejectWith(apiError(status, type, `server says ${type}`));
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, definitionFlags, DATASET_ID, deps);
    expect(getExitCode()).toBe(1);
    const err = stderr.join("");
    expect(err).toContain(`Error: HTTP ${status}: server says ${type}`);
    expect(err).toContain(hint);
  });

  test("managed_dataset shows the server's message, which names the owner", async () => {
    const message =
      'Dataset 41000002 (Logs/errors) is managed by "Datastream 7" and cannot be manually updated';
    rejectWith(apiError(403, "managed_dataset", message));
    const { context, stderr } = createMockContext();
    await update.call(context, { label: "L" }, DATASET_ID, deps);
    expect(stderr.join("")).toBe(`✗ Error: HTTP 403: ${message}\n`);
  });

  test("feature_not_enabled shows the shared message", async () => {
    rejectWith(apiError(403, "feature_not_enabled", "off"));
    const { context, stderr } = createMockContext();
    await update.call(context, definitionFlags, DATASET_ID, deps);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("a server error says to check before retrying", async () => {
    rejectWith(
      apiError(500, "internal_error", "Timed out updating dataset 41000002"),
    );
    const { context, stderr } = createMockContext();
    await update.call(context, { label: "L" }, DATASET_ID, deps);
    expect(stderr.join("")).toContain(
      "Check with 'observe dataset view 41000002' before retrying.",
    );
  });
});
