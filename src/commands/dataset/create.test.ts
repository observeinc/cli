import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { DatasetDefinitionType } from "../../rest/generated";
import type { createDataset } from "../../rest/dataset/create-dataset";
import { ResponseError } from "../../rest/generated/runtime";
import { create } from "./create";
import { parseInputBinding } from "./parse";
import {
  apiError,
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

describe("dataset create", () => {
  beforeEach(() => {
    createFn.mockClear();
    createFn.mockImplementation(() => Promise.resolve(datasetStub()));
    readFile.mockClear();
  });

  test("creates the dataset from flags", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await create.call(context, flags, deps);

    expect(getExitCode()).toBeUndefined();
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
    const out = stdout.join("");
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
    const { context, stdout, getExitCode } = createMockContext();
    await create.call(
      context,
      { ...flags, dryRun: true, computeDiscardedData: true },
      deps,
    );

    expect(getExitCode()).toBeUndefined();
    expect(createFn.mock.calls[0]![0]).toMatchObject({
      dryRun: true,
      computeDiscardedData: true,
    });
    const out = stdout.join("");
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
      const { context, stdout } = createMockContext();
      await create.call(context, { ...flags, ...output }, deps);
      expect(JSON.parse(stdout.join(""))).toEqual(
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
    const { context, getExitCode } = createMockContext();
    await create.call(context, { file: "-" }, deps);

    expect(getExitCode()).toBeUndefined();
    expect(readFile.mock.calls[0]![0]).toBe("-");
    expect(createFn.mock.calls[0]![0].body).toEqual(request as never);
  });

  test("refuses invalid flags before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { ...flags, file: "x.json" }, deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--file already contains the request");
    expect(readFile).not.toHaveBeenCalled();
    expect(createFn).not.toHaveBeenCalled();
  });

  test("a taken label points at list and update", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(apiError(409, "already_exists", "label is taken")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, deps);

    expect(getExitCode()).toBe(1);
    const err = stderr.join("");
    expect(err).toContain("Error: HTTP 409: label is taken");
    expect(err).toContain(
      `Find it with: observe dataset list --filter 'label == "Logs/errors"'\n`,
    );
    expect(err).toContain("observe dataset update");
  });

  test("the suggested list command quotes the label for the shell", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(apiError(409, "already_exists", "label is taken")),
    );
    const { context, stderr } = createMockContext();
    await create.call(context, { ...flags, label: "Logs/John's API" }, deps);
    expect(stderr.join("")).toContain(
      `observe dataset list --filter 'label == "Logs/John'\\''s API"'\n`,
    );
  });

  test("a missing input says so", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(apiError(404, "not_found", "dataset 1 not found")),
    );
    const { context, stderr } = createMockContext();
    await create.call(context, flags, deps);
    const err = stderr.join("");
    expect(err).toContain("Error: HTTP 404: dataset 1 not found");
    expect(err).toContain("An input dataset or the storage integration");
  });

  test("a compile error shows the server's message", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(
        apiError(400, "bad_request", "stage stage, line 1: unknown verb"),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toBe(
      "✗ Error: HTTP 400: stage stage, line 1: unknown verb\n",
    );
  });

  test("a server error warns that the dataset may exist", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(apiError(500, "internal_error", "oops")),
    );
    const { context, stderr } = createMockContext();
    await create.call(context, flags, deps);
    expect(stderr.join("")).toContain("may have been created anyway");

    const dry = createMockContext();
    await create.call(dry.context, { ...flags, dryRun: true }, deps);
    expect(dry.stderr.join("")).not.toContain("may have been created");
  });

  test("a server error looks the label up as the server stores it", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(apiError(503, "unavailable", "try later")),
    );
    const { context, stderr } = createMockContext();
    await create.call(context, { ...flags, label: "  Logs/John's API " }, deps);
    expect(stderr.join("")).toContain(
      `Before retrying, check with: observe dataset list --filter 'label == "Logs/John'\\''s API"'\n`,
    );
  });

  test("a server error with a Location points at the dataset it names", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(
        new ResponseError(
          new Response(
            JSON.stringify({ type: "internal_error", message: "oops" }),
            {
              status: 500,
              headers: {
                "content-type": "application/json",
                location: "/v1/datasets/41000099",
              },
            },
          ),
        ),
      ),
    );
    const { context, stderr } = createMockContext();
    await create.call(context, flags, deps);
    const err = stderr.join("");
    expect(err).toContain(
      "The dataset was created as 41000099 before the error. Check it with 'observe dataset view 41000099' before retrying.",
    );
    expect(err).not.toContain("dataset list");
  });

  test("feature_not_enabled shows the shared message", async () => {
    createFn.mockImplementation(() =>
      Promise.reject(apiError(403, "feature_not_enabled", "off")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, flags, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
