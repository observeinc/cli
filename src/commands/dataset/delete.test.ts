import { beforeEach, describe, expect, mock, test } from "bun:test";
import { PassThrough } from "node:stream";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { DatasetDefinitionType } from "../../rest/generated";
import type { deleteDataset } from "../../rest/dataset/delete-dataset";
import type { getDataset } from "../../rest/dataset/get-dataset";
import { remove } from "./delete";
import {
  apiError,
  DATASET_ID,
  datasetStub,
  impactStub,
  loadConfigStub,
} from "./test-fixtures";

suppressAnsiColor();

const downstream = { id: "41000009", record: { label: "Logs/rollup" } };
const brokenDownstream = {
  type: "compilation_error",
  dataset: { id: "41000010" },
  message: "input @errors is gone",
  location: "rebuild",
  time: "2026-01-01T00:00:00Z",
  hasExistingError: false,
};
const deletedImpact = impactStub({
  affectedDatasets: [{ id: DATASET_ID }, downstream as never],
  dependencyErrors: [brokenDownstream],
});

const getFn = mock<typeof getDataset>(() => Promise.resolve(datasetStub()));
const deleteFn = mock<typeof deleteDataset>(() =>
  Promise.resolve(deletedImpact),
);
const confirmFn = mock((_name: string) => Promise.resolve(true));

/** Deps with an injected prompt that answers `answer`, or no prompt at all. */
function depsWith(answer?: boolean) {
  confirmFn.mockImplementation(() => Promise.resolve(answer ?? true));
  return {
    loadConfig: loadConfigStub,
    getDataset: getFn,
    deleteDataset: deleteFn,
    ...(answer !== undefined && { confirmFn }),
  };
}

describe("dataset delete", () => {
  beforeEach(() => {
    getFn.mockClear();
    getFn.mockImplementation(() => Promise.resolve(datasetStub()));
    deleteFn.mockClear();
    deleteFn.mockImplementation(() => Promise.resolve(deletedImpact));
    confirmFn.mockClear();
  });

  test("refuses a non-numeric id before anything else", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, { json: true }, "logs", depsWith(true));
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toBe("✗ Dataset IDs are numeric: logs\n");
    expect(getFn).not.toHaveBeenCalled();
  });

  test.each([[{ json: true }], [{ format: "json" as const }]])(
    "%p without --yes is refused before any request",
    async (output) => {
      const { context, stderr, getExitCode } = createMockContext();
      await remove.call(context, output, DATASET_ID, depsWith(true));
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain("need --yes");
      expect(getFn).not.toHaveBeenCalled();
      expect(deleteFn).not.toHaveBeenCalled();
    },
  );

  test("without a TTY and without --yes, stops before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, {}, DATASET_ID, depsWith());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(
      "Deleting a dataset is irreversible. Use --yes to confirm in non-interactive mode.",
    );
    expect(getFn).not.toHaveBeenCalled();
  });

  test("--yes reads the dataset, then deletes without a prompt or preview", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(
      context,
      { yes: true, ifMatch: "v1" },
      DATASET_ID,
      depsWith(false),
    );

    expect(getExitCode()).toBeUndefined();
    expect(getFn.mock.calls[0]![0].id).toBe(DATASET_ID);
    expect(confirmFn).not.toHaveBeenCalled();
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({
      id: DATASET_ID,
      ifMatch: "v1",
    });
    expect(deleteFn.mock.calls[0]![0].dryRun).toBeUndefined();
    const out = stdout.join("");
    expect(out).toContain('Deleted dataset 41000002 ("Logs/errors").');
    // The deleted dataset is the headline, not an affected one.
    expect(out).toContain("Affected datasets (1):\n");
    expect(out).toContain("  Logs/rollup (41000009)");
    expect(out).toContain("  41000010: input @errors is gone");
  });

  test("--yes --json prints the impact and whether anything was deleted", async () => {
    const { context, stdout } = createMockContext();
    await remove.call(
      context,
      { yes: true, json: true },
      DATASET_ID,
      depsWith(),
    );
    expect(JSON.parse(stdout.join(""))).toEqual({
      id: DATASET_ID,
      label: "Logs/errors",
      deleted: true,
      ...deletedImpact,
    });
  });

  test("says so when the delete removed nothing", async () => {
    deleteFn.mockImplementation(() => Promise.resolve(impactStub()));
    const json = createMockContext();
    await remove.call(
      json.context,
      { yes: true, json: true },
      DATASET_ID,
      depsWith(),
    );
    expect(JSON.parse(json.stdout.join(""))).toMatchObject({ deleted: false });

    const human = createMockContext();
    await remove.call(human.context, { yes: true }, DATASET_ID, depsWith());
    expect(human.stdout.join("")).toContain(
      'Nothing was deleted: dataset 41000002 ("Logs/errors") is already gone',
    );
  });

  test("previews the impact, asks, then deletes", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(context, {}, DATASET_ID, depsWith(true));

    expect(getExitCode()).toBeUndefined();
    expect(deleteFn).toHaveBeenCalledTimes(2);
    expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
    expect(deleteFn.mock.calls[1]![0].dryRun).toBeUndefined();
    expect(confirmFn.mock.calls[0]![0]).toBe("Logs/errors (41000002)");
    const out = stdout.join("");
    const warning = out.indexOf("permanently discards its data");
    expect(warning).toBeGreaterThan(-1);
    expect(out.indexOf("Logs/rollup (41000009)")).toBeGreaterThan(warning);
    expect(out).toContain("Deleted dataset");
  });

  test("end of input at the real prompt cancels and deletes nothing", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    const stdin = Object.assign(new PassThrough(), { isTTY: true });
    Object.assign(context.process, { stdin });
    const run = remove.call(context, {}, DATASET_ID, depsWith());
    // Ctrl-D once the prompt is up: stdin ends without an answer.
    while (!stdout.join("").includes("[y/N]")) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    stdin.end();
    await run;

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Deletion cancelled.");
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
  });

  test("does not prompt when the preview finds nothing to delete", async () => {
    deleteFn.mockImplementation(() => Promise.resolve(impactStub()));
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(context, {}, DATASET_ID, depsWith(true));

    expect(getExitCode()).toBeUndefined();
    expect(confirmFn).not.toHaveBeenCalled();
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
    const out = stdout.join("");
    expect(out).toContain(
      'Nothing was deleted: dataset 41000002 ("Logs/errors") is already gone, or you cannot view it.',
    );
    expect(out).not.toContain("permanently discards");
  });

  test("lists at most 20 affected datasets before the prompt", async () => {
    deleteFn.mockImplementation(() =>
      Promise.resolve(
        impactStub({
          affectedDatasets: Array.from({ length: 25 }, (_, i) => ({
            id: String(500 + i),
          })),
        }),
      ),
    );
    const { context, stdout } = createMockContext();
    await remove.call(context, {}, DATASET_ID, depsWith(true));
    const out = stdout.join("");
    expect(out).toContain("Affected datasets (25):");
    expect(out).toContain("  519\n");
    expect(out).not.toContain("  520\n");
    expect(out).toContain("  ... and 5 more");
  });

  test("declining deletes nothing", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, {}, DATASET_ID, depsWith(false));
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Deletion cancelled.");
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
  });

  test("--dry-run needs no --yes or TTY and deletes nothing", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await remove.call(context, { dryRun: true }, DATASET_ID, depsWith());

    expect(getExitCode()).toBeUndefined();
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
    expect(confirmFn).not.toHaveBeenCalled();
    const out = stdout.join("");
    expect(out).toContain(
      'Dry run succeeded — dataset 41000002 ("Logs/errors") was not deleted.',
    );
    expect(out).toContain("Logs/rollup (41000009)");
  });

  test("--dry-run --json prints the preview", async () => {
    const { context, stdout } = createMockContext();
    await remove.call(
      context,
      { dryRun: true, json: true },
      DATASET_ID,
      depsWith(),
    );
    expect(JSON.parse(stdout.join(""))).toEqual({
      id: DATASET_ID,
      label: "Logs/errors",
      dryRun: true,
      ...deletedImpact,
    });
  });

  test("an unknown dataset is reported before any delete", async () => {
    getFn.mockImplementation(() =>
      Promise.reject(apiError(404, "not_found", "nope")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, { yes: true }, DATASET_ID, depsWith());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toBe("✗ Dataset not found: 41000002\n");
    expect(deleteFn).not.toHaveBeenCalled();
  });

  test.each([
    [{ isSource: true }],
    [{ definitionType: DatasetDefinitionType.Source }],
  ])("refuses a source dataset %p", async (overrides) => {
    getFn.mockImplementation(() => Promise.resolve(datasetStub(overrides)));
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, { dryRun: true }, DATASET_ID, depsWith(true));
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(
      "is a source dataset. Delete it with 'observe source-dataset delete 41000002'.",
    );
    expect(deleteFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
  });

  test.each([
    [{ id: "9", record: { label: "Kubernetes" } }, '"Kubernetes"'],
    [{ id: "9" }, '"9"'],
  ])("refuses a managed dataset %p", async (managedBy, owner) => {
    getFn.mockImplementation(() =>
      Promise.resolve(datasetStub({ managedBy: managedBy as never })),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, {}, DATASET_ID, depsWith(true));
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(
      `Dataset 41000002 ("Logs/errors") is managed by ${owner} and cannot be manually deleted.`,
    );
    expect(deleteFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
  });

  test("not_a_derived_dataset from the server points at source-dataset delete", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(apiError(400, "not_a_derived_dataset", "not derived")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, { yes: true }, DATASET_ID, depsWith());
    expect(getExitCode()).toBe(1);
    const err = stderr.join("");
    expect(err).toContain("Error: HTTP 400: not derived");
    expect(err).toContain("observe source-dataset delete 41000002");
  });

  test("managed_dataset from the server shows its message", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(
        apiError(403, "managed_dataset", "cannot be manually deleted"),
      ),
    );
    const { context, stderr } = createMockContext();
    await remove.call(context, { yes: true }, DATASET_ID, depsWith());
    expect(stderr.join("")).toBe(
      "✗ Error: HTTP 403: cannot be manually deleted\n",
    );
  });

  test("feature_not_enabled shows the shared message", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(apiError(403, "feature_not_enabled", "off")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, { dryRun: true }, DATASET_ID, depsWith());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
