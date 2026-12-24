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
  captureRun,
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

function run({
  flags = {},
  id = DATASET_ID,
  answer,
}: {
  flags?: Parameters<typeof remove>[0];
  id?: string;
  answer?: boolean;
} = {}) {
  return captureRun((context) =>
    remove.call(context, flags, id, depsWith(answer)),
  );
}

function expectOnlyTheDryRunSent() {
  expect(deleteFn).toHaveBeenCalledTimes(1);
  expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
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
    const { err, exitCode } = await run({
      flags: { json: true },
      id: "logs",
      answer: true,
    });
    expect(exitCode).toBe(1);
    expect(err).toBe("✗ Dataset IDs are numeric: logs\n");
    expect(getFn).not.toHaveBeenCalled();
  });

  test.each([[{ json: true }], [{ format: "json" as const }]])(
    "%p without --yes is refused before any request",
    async (flags) => {
      const { err, exitCode } = await run({ flags, answer: true });
      expect(exitCode).toBe(1);
      expect(err).toContain("need --yes");
      expect(getFn).not.toHaveBeenCalled();
      expect(deleteFn).not.toHaveBeenCalled();
    },
  );

  test("without a TTY and without --yes, stops before any request", async () => {
    const { err, exitCode } = await run();
    expect(exitCode).toBe(1);
    expect(err).toContain(
      "Deleting a dataset is irreversible. Use --yes to confirm in non-interactive mode.",
    );
    expect(getFn).not.toHaveBeenCalled();
  });

  test("--yes reads the dataset, then deletes without a prompt or preview", async () => {
    const { out, exitCode } = await run({
      flags: { yes: true, ifMatch: "v1" },
      answer: false,
    });

    expect(exitCode).toBeUndefined();
    expect(getFn.mock.calls[0]![0].id).toBe(DATASET_ID);
    expect(confirmFn).not.toHaveBeenCalled();
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({
      id: DATASET_ID,
      ifMatch: "v1",
    });
    expect(deleteFn.mock.calls[0]![0].dryRun).toBeUndefined();
    expect(out).toContain('Deleted dataset 41000002 ("Logs/errors").');
    // The deleted dataset is the headline, not an affected one.
    expect(out).toContain("Affected datasets (1):\n");
    expect(out).toContain("  Logs/rollup (41000009)");
    expect(out).toContain("  41000010: input @errors is gone");
  });

  test("--yes --json prints the impact and whether anything was deleted", async () => {
    const { out } = await run({ flags: { yes: true, json: true } });
    expect(JSON.parse(out)).toEqual({
      id: DATASET_ID,
      label: "Logs/errors",
      deleted: true,
      ...deletedImpact,
    });
  });

  test("says so when the delete removed nothing", async () => {
    deleteFn.mockImplementation(() => Promise.resolve(impactStub()));
    const json = await run({ flags: { yes: true, json: true } });
    expect(JSON.parse(json.out)).toMatchObject({ deleted: false });

    const human = await run({ flags: { yes: true } });
    expect(human.out).toContain(
      'Nothing was deleted: dataset 41000002 ("Logs/errors") is already gone',
    );
  });

  test("previews the impact, asks, then deletes", async () => {
    const { out, exitCode } = await run({ answer: true });

    expect(exitCode).toBeUndefined();
    expect(deleteFn).toHaveBeenCalledTimes(2);
    expect(deleteFn.mock.calls[0]![0].dryRun).toBe(true);
    expect(deleteFn.mock.calls[1]![0].dryRun).toBeUndefined();
    expect(confirmFn.mock.calls[0]![0]).toBe("Logs/errors (41000002)");
    const warning = out.indexOf("permanently discards its data");
    expect(warning).toBeGreaterThan(-1);
    expect(out.indexOf("Logs/rollup (41000009)")).toBeGreaterThan(warning);
    expect(out).toContain("Deleted dataset");
  });

  test("end of input at the real prompt cancels and deletes nothing", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    const stdin = Object.assign(new PassThrough(), { isTTY: true });
    Object.assign(context.process, { stdin });
    const running = remove.call(context, {}, DATASET_ID, depsWith());
    // Ctrl-D once the prompt is up: stdin ends without an answer.
    while (!stdout.join("").includes("[y/N]")) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    stdin.end();
    await running;

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Deletion cancelled.");
    expectOnlyTheDryRunSent();
  });

  test("does not prompt when the preview finds nothing to delete", async () => {
    deleteFn.mockImplementation(() => Promise.resolve(impactStub()));
    const { out, exitCode } = await run({ answer: true });

    expect(exitCode).toBeUndefined();
    expect(confirmFn).not.toHaveBeenCalled();
    expectOnlyTheDryRunSent();
    expect(out).toContain(
      'Nothing was deleted: dataset 41000002 ("Logs/errors") is already gone, or you cannot view it.',
    );
    expect(out).not.toContain("permanently discards");
  });

  test("lists at most 20 affected datasets before the prompt", async () => {
    const affectedDatasets = Array.from({ length: 25 }, (_, i) => ({
      id: String(500 + i),
    }));
    deleteFn.mockImplementation(() =>
      Promise.resolve(impactStub({ affectedDatasets })),
    );
    const { out } = await run({ answer: true });
    expect(out).toContain("Affected datasets (25):");
    expect(out).toContain("  519\n");
    expect(out).not.toContain("  520\n");
    expect(out).toContain("  ... and 5 more");
  });

  test("declining deletes nothing", async () => {
    const { err, exitCode } = await run({ answer: false });
    expect(exitCode).toBe(1);
    expect(err).toContain("Deletion cancelled.");
    expectOnlyTheDryRunSent();
  });

  test("--dry-run needs no --yes or TTY and deletes nothing", async () => {
    const { out, exitCode } = await run({ flags: { dryRun: true } });

    expect(exitCode).toBeUndefined();
    expectOnlyTheDryRunSent();
    expect(confirmFn).not.toHaveBeenCalled();
    expect(out).toContain(
      'Dry run succeeded — dataset 41000002 ("Logs/errors") was not deleted.',
    );
    expect(out).toContain("Logs/rollup (41000009)");
  });

  test("--dry-run --json prints the preview", async () => {
    const { out } = await run({ flags: { dryRun: true, json: true } });
    expect(JSON.parse(out)).toEqual({
      id: DATASET_ID,
      label: "Logs/errors",
      dryRun: true,
      wouldDelete: true,
      ...deletedImpact,
    });
  });

  test("--dry-run says so when the dataset is gone by the preview", async () => {
    const gone = impactStub();
    deleteFn.mockImplementation(() => Promise.resolve(gone));
    const human = await run({ flags: { dryRun: true } });
    expect(human.exitCode).toBeUndefined();
    expect(human.out).toContain(
      'Nothing would be deleted: dataset 41000002 ("Logs/errors") is already gone, or you cannot view it.',
    );
    expect(human.out).not.toContain("Dry run succeeded");

    const json = await run({ flags: { dryRun: true, json: true } });
    expect(json.exitCode).toBeUndefined();
    expect(JSON.parse(json.out)).toEqual({
      id: DATASET_ID,
      label: "Logs/errors",
      dryRun: true,
      wouldDelete: false,
      ...gone,
    });
  });

  test("a server error on the delete says to check before retrying", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(apiError(500, "internal_error", "timed out")),
    );
    const { err, exitCode } = await run({ flags: { yes: true } });
    expect(exitCode).toBe(1);
    expect(err).toContain("Error: HTTP 500: timed out");
    expect(err).toContain(
      "The delete may have completed anyway. Check with 'observe dataset view 41000002' before retrying.",
    );
  });

  test.each([
    ["--dry-run", { dryRun: true }],
    ["the preview before the prompt", {}],
  ])(
    "a server error on %s does not suggest a delete happened",
    async (_, flags) => {
      deleteFn.mockImplementation(() =>
        Promise.reject(apiError(500, "internal_error", "timed out")),
      );
      const { err, exitCode } = await run({ flags, answer: true });
      expect(exitCode).toBe(1);
      expectOnlyTheDryRunSent();
      expect(err).toContain("Error: HTTP 500: timed out");
      expect(err).not.toContain("may have completed");
    },
  );

  test("an unknown dataset is reported before any delete", async () => {
    getFn.mockImplementation(() =>
      Promise.reject(apiError(404, "not_found", "nope")),
    );
    const { err, exitCode } = await run({ flags: { yes: true } });
    expect(exitCode).toBe(1);
    expect(err).toBe("✗ Dataset not found: 41000002\n");
    expect(deleteFn).not.toHaveBeenCalled();
  });

  test.each([
    [{ isSource: true }],
    [{ definitionType: DatasetDefinitionType.Source }],
  ])("refuses a source dataset %p", async (overrides) => {
    getFn.mockImplementation(() => Promise.resolve(datasetStub(overrides)));
    const { err, exitCode } = await run({
      flags: { dryRun: true },
      answer: true,
    });
    expect(exitCode).toBe(1);
    expect(err).toContain(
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
    const { err, exitCode } = await run({ answer: true });
    expect(exitCode).toBe(1);
    expect(err).toContain(
      `Dataset 41000002 ("Logs/errors") is managed by ${owner} and cannot be manually deleted.`,
    );
    expect(deleteFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
  });

  test("not_a_derived_dataset from the server points at source-dataset delete", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(apiError(400, "not_a_derived_dataset", "not derived")),
    );
    const { err, exitCode } = await run({ flags: { yes: true } });
    expect(exitCode).toBe(1);
    expect(err).toContain("Error: HTTP 400: not derived");
    expect(err).toContain("observe source-dataset delete 41000002");
  });

  test("managed_dataset from the server shows its message", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(
        apiError(403, "managed_dataset", "cannot be manually deleted"),
      ),
    );
    const { err } = await run({ flags: { yes: true } });
    expect(err).toBe("✗ Error: HTTP 403: cannot be manually deleted\n");
  });

  test("feature_not_enabled shows the shared message", async () => {
    deleteFn.mockImplementation(() =>
      Promise.reject(apiError(403, "feature_not_enabled", "off")),
    );
    const { err, exitCode } = await run({ flags: { dryRun: true } });
    expect(exitCode).toBe(1);
    expect(err).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
