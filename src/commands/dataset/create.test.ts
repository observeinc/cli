import { beforeEach, describe, expect, mock, test } from "bun:test";
import { suppressAnsiColor } from "../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { DatasetDefinitionType } from "../../rest/generated";
import type { createDataset } from "../../rest/dataset/create-dataset";
import { create } from "./create";
import { parseInputBinding } from "./parse";
import {
  apiError,
  captureRun,
  datasetStub,
  impactStub,
  loadConfigStub,
} from "./test-fixtures";

suppressAnsiColor();

const createFn = mock<typeof createDataset>(() =>
  Promise.resolve(datasetStub()),
);
const readFile = mock((_path: string) => "{}");
const deps = { loadConfig: loadConfigStub, createDataset: createFn, readFile };

const flags = {
  label: "Logs/errors",
  input: [parseInputBinding("logs=41000001")],
  opal: "filter true",
};

function run(overrides: Parameters<typeof create>[0] = {}) {
  return captureRun((context) =>
    create.call(context, { ...flags, ...overrides }, deps),
  );
}

function rejectWith(error: Error) {
  createFn.mockImplementation(() => Promise.reject(error));
}

describe("dataset create", () => {
  beforeEach(() => {
    createFn.mockClear();
    createFn.mockImplementation(() => Promise.resolve(datasetStub()));
    readFile.mockClear();
  });

  test("creates the dataset from flags", async () => {
    const { out, exitCode } = await run();

    expect(exitCode).toBeUndefined();
    const call = createFn.mock.calls[0]![0];
    expect(call.body).toEqual({
      label: "Logs/errors",
      definition: {
        type: DatasetDefinitionType.Opal,
        opal: {
          outputStage: "stage",
          stages: [
            {
              id: "stage",
              pipeline: ["filter true"],
              inputs: flags.input,
            },
          ],
        },
      },
    });
    expect(call.dryRun).toBeUndefined();
    expect(call.computeDiscardedData).toBeUndefined();
    expect(out).toContain('Created dataset 41000002 — "Logs/errors"');
    // The new dataset is the only affected one; the headline names it.
    expect(out).not.toContain("Affected datasets");
  });

  test("--dry-run previews the schema and impact", async () => {
    createFn.mockImplementation(() =>
      Promise.resolve(
        datasetStub({
          id: "0",
          changeImpact: impactStub({
            affectedDatasets: [{ id: "0" }],
            discardedData: [],
          }),
        }),
      ),
    );
    const { out, exitCode } = await run({
      dryRun: true,
      computeDiscardedData: true,
    });

    expect(exitCode).toBeUndefined();
    expect(createFn.mock.calls[0]![0]).toMatchObject({
      dryRun: true,
      computeDiscardedData: true,
    });
    expect(out).toContain("Dry run succeeded — dataset was not created.");
    expect(out).toContain("Label: Logs/errors");
    expect(out).toContain("Kind: Event");
    expect(out).toContain("Fields (2): timestamp (Timestamp), body (String)");
    expect(out).toContain("No existing data would be discarded.");
    expect(out).not.toContain("Created dataset");
  });

  test.each([[{ format: "json" as const }], [{ json: true }]])(
    "%p prints only the created dataset as JSON",
    async (output) => {
      const { out } = await run(output);
      expect(JSON.parse(out)).toEqual(
        JSON.parse(JSON.stringify(datasetStub())),
      );
    },
  );

  test("--file sends the file as the request", async () => {
    const request = {
      label: "Logs/file",
      definition: { type: "OPAL", opal: { outputStage: "a", stages: [] } },
    };
    readFile.mockImplementation(() => JSON.stringify(request));
    const { exitCode } = await captureRun((context) =>
      create.call(context, { file: "-" }, deps),
    );

    expect(exitCode).toBeUndefined();
    expect(readFile.mock.calls[0]![0]).toBe("-");
    expect(createFn.mock.calls[0]![0].body).toEqual(request as never);
  });

  test("refuses invalid flags before any request", async () => {
    const { err, exitCode } = await run({ file: "x.json" });

    expect(exitCode).toBe(1);
    expect(err).toContain("--file already contains the request");
    expect(readFile).not.toHaveBeenCalled();
    expect(createFn).not.toHaveBeenCalled();
  });

  test("a taken label points at list and update", async () => {
    rejectWith(apiError(409, "already_exists", "label is taken"));
    const { err, exitCode } = await run();

    expect(exitCode).toBe(1);
    expect(err).toContain("Error: HTTP 409: label is taken");
    expect(err).toContain(
      `Find it with: observe dataset list --filter 'label == "Logs/errors"'\n`,
    );
    expect(err).toContain("observe dataset update");
  });

  test("the suggested list command quotes the label for the shell", async () => {
    rejectWith(apiError(409, "already_exists", "label is taken"));
    const { err } = await run({ label: "Logs/John's API" });
    expect(err).toContain(
      `observe dataset list --filter 'label == "Logs/John'\\''s API"'\n`,
    );
  });

  test("a missing input says so", async () => {
    rejectWith(apiError(404, "not_found", "dataset 1 not found"));
    const { err } = await run();
    expect(err).toContain("Error: HTTP 404: dataset 1 not found");
    expect(err).toContain("An input dataset or the storage integration");
  });

  test("a compile error shows the server's message", async () => {
    rejectWith(
      apiError(400, "bad_request", "stage stage, line 1: unknown verb"),
    );
    const { err, exitCode } = await run();
    expect(exitCode).toBe(1);
    expect(err).toBe("✗ Error: HTTP 400: stage stage, line 1: unknown verb\n");
  });

  test("a server error warns that the dataset may exist", async () => {
    rejectWith(apiError(500, "internal_error", "oops"));
    const { err } = await run();
    expect(err).toContain("may have been created anyway");

    const dry = await run({ dryRun: true });
    expect(dry.err).not.toContain("may have been created");
  });

  test("a server error looks the label up as the server stores it", async () => {
    rejectWith(apiError(503, "unavailable", "try later"));
    const { err } = await run({ label: "  Logs/John's API " });
    expect(err).toContain(
      `Before retrying, check with: observe dataset list --filter 'label == "Logs/John'\\''s API"'\n`,
    );
  });

  test("a server error with a Location points at the dataset it names", async () => {
    const error = apiError(500, "internal_error", "oops");
    error.response.headers.set("location", "/v1/datasets/41000099");
    rejectWith(error);
    const { err } = await run();
    expect(err).toContain(
      "The dataset was created as 41000099 before the error. Check it with 'observe dataset view 41000099' before retrying.",
    );
    expect(err).not.toContain("dataset list");
  });

  test("feature_not_enabled shows the shared message", async () => {
    rejectWith(apiError(403, "feature_not_enabled", "off"));
    const { err, exitCode } = await run();
    expect(exitCode).toBe(1);
    expect(err).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
