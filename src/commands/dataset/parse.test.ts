import { describe, expect, mock, test } from "bun:test";
import { resolve } from "node:path";
import {
  DatasetDefinitionType,
  DatasetInputRole,
  type DatasetUpdateRequest,
  OpalVersion,
} from "../../rest/generated";
import {
  buildCreateBody,
  buildUpdateBody,
  type CreateBodyFlags,
  formatChangeImpact,
  parseInputBinding,
  readJsonInput,
  type UpdateBodyFlags,
} from "./parse";
import { impactStub } from "./test-fixtures";

const logs = parseInputBinding("logs=41000001");

function reader(content: unknown) {
  return mock((_path: string) =>
    typeof content === "string" ? content : JSON.stringify(content),
  );
}

function createWith({
  flags,
  content,
}: {
  flags: CreateBodyFlags;
  content?: unknown;
}) {
  return buildCreateBody({ flags, readFile: reader(content) });
}

function updateWith({
  flags,
  content,
}: {
  flags: UpdateBodyFlags;
  content?: unknown;
}) {
  return buildUpdateBody({ flags, readFile: reader(content) });
}

const createFromFile = (content: unknown) =>
  createWith({ flags: { file: "-" }, content });
const updateFromFile = (content: unknown) =>
  updateWith({ flags: { file: "-" }, content });

describe("parseInputBinding", () => {
  test("binds a name to a dataset id as a data input", () => {
    expect(parseInputBinding("logs=41000001")).toEqual({
      inputName: "logs",
      inputRole: DatasetInputRole.Data,
      dataset: { id: "41000001" },
    });
  });

  test("drops the @ OPAL uses for the name", () => {
    expect(parseInputBinding("@logs=7").inputName).toBe("logs");
  });

  test.each(["logs", "=7", "@=7", "my logs=7", " =7"])(
    "rejects %p without a usable name",
    (value) => {
      expect(() => parseInputBinding(value)).toThrow(
        `Invalid input "${value}". Use name=datasetId`,
      );
    },
  );

  test.each(["logs=", "logs=abc", "logs=7=8", "logs= 7"])(
    "rejects %p without a numeric dataset id",
    (value) => {
      expect(() => parseInputBinding(value)).toThrow("Dataset IDs are numeric");
    },
  );
});

describe("readJsonInput", () => {
  test("reads - from standard input", () => {
    const readFile = reader({ label: "x" });
    expect(readJsonInput({ file: "-", readFile })).toEqual({ label: "x" });
    expect(readFile.mock.calls[0]![0]).toBe("-");
  });

  test("resolves a path against the working directory", () => {
    const readFile = reader({});
    readJsonInput({ file: "dataset.json", readFile });
    expect(readFile.mock.calls[0]![0]).toBe(resolve("dataset.json"));
  });

  test("names the flag when the JSON does not parse", () => {
    expect(() => readJsonInput({ file: "-", readFile: reader("{") })).toThrow(
      "Failed to parse --file",
    );
  });

  test.each([[""], [" \n\t"]])(
    "says standard input was empty for %p",
    (content) => {
      expect(() =>
        readJsonInput({ file: "-", readFile: reader(content) }),
      ).toThrow(
        "--file - received empty input on standard input. Pipe a JSON object or pass a file path.",
      );
    },
  );

  test("says an empty file is empty", () => {
    expect(() =>
      readJsonInput({ file: "dataset.json", readFile: reader("\n") }),
    ).toThrow("--file is empty; expected a JSON object.");
  });

  test.each([["[]"], ["null"], ["3"], ['"text"']])(
    "rejects %p, which is not an object",
    (content) => {
      expect(() =>
        readJsonInput({ file: "-", readFile: reader(content) }),
      ).toThrow("--file must contain a JSON object.");
    },
  );
});

describe("buildCreateBody from flags", () => {
  test("builds a one-stage OPAL definition", () => {
    const body = createWith({
      flags: {
        label: "Logs/errors",
        description: "Only errors",
        icon: "bug",
        objectTag: [{ team: ["core"] }, { team: ["infra"] }, { env: ["prod"] }],
        input: [logs, parseInputBinding("hosts=41000003")],
        opal: "filter severity = 'error'\nmake_col x:1",
        stageId: "main",
        opalVersion: OpalVersion.V20260930,
      },
    });
    expect(body).toEqual({
      label: "Logs/errors",
      description: "Only errors",
      icon: "bug",
      objectTags: { team: ["core", "infra"], env: ["prod"] },
      definition: {
        type: DatasetDefinitionType.Opal,
        opal: {
          opalVersion: OpalVersion.V20260930,
          outputStage: "main",
          stages: [
            {
              id: "main",
              pipeline: ["filter severity = 'error'\nmake_col x:1"],
              inputs: [
                logs,
                {
                  inputName: "hosts",
                  inputRole: DatasetInputRole.Data,
                  dataset: { id: "41000003" },
                },
              ],
            },
          ],
        },
      },
    });
  });

  test("defaults the stage id and leaves the OPAL version to the server", () => {
    const body = createWith({
      flags: { label: "L", opal: "filter true", input: [logs] },
    });
    expect(body).toEqual({
      label: "L",
      definition: {
        type: DatasetDefinitionType.Opal,
        opal: {
          outputStage: "stage",
          stages: [{ id: "stage", pipeline: ["filter true"], inputs: [logs] }],
        },
      },
    });
  });

  test("allows no --input, for OPAL that declares its own inputs", () => {
    const body = createWith({ flags: { label: "L", opal: "from @logs" } });
    expect(body.definition.opal?.stages[0]?.inputs).toEqual([]);
  });

  test("rejects an input name given twice", () => {
    expect(() =>
      createWith({
        flags: {
          label: "L",
          opal: "filter true",
          input: [logs, parseInputBinding("@logs=5")],
        },
      }),
    ).toThrow("--input names logs more than once");
  });

  test("requires --label", () => {
    expect(() => createWith({ flags: { opal: "filter true" } })).toThrow(
      "--label is required",
    );
  });

  test("requires --opal", () => {
    expect(() => createWith({ flags: { label: "L", input: [logs] } })).toThrow(
      "--opal is required",
    );
  });

  test("--compute-discarded-data requires --dry-run", () => {
    expect(() =>
      createWith({
        flags: { label: "L", opal: "x", computeDiscardedData: true },
      }),
    ).toThrow("--compute-discarded-data requires --dry-run");
    expect(() =>
      createWith({
        flags: {
          label: "L",
          opal: "x",
          computeDiscardedData: true,
          dryRun: true,
        },
      }),
    ).not.toThrow();
  });
});

const fileRequest = {
  label: "Logs/errors",
  description: null,
  objectTags: { team: ["core"] },
  definition: {
    type: "OPAL",
    opal: {
      outputStage: "b",
      stages: [
        { id: "a", pipeline: ["filter true"], inputs: [] },
        {
          id: "b",
          pipeline: ["make_col x:1"],
          inputs: [{ inputName: "a", stageId: "a" }],
        },
      ],
      ui: { layout: 1 },
    },
  },
};

describe("buildCreateBody from --file", () => {
  test("sends the file as the request", () => {
    expect(createFromFile(fileRequest)).toEqual(fileRequest as never);
  });

  test("names every body flag combined with --file, before reading it", () => {
    const readFile = reader(fileRequest);
    expect(() =>
      buildCreateBody({
        flags: {
          file: "-",
          label: "L",
          objectTag: [{ a: ["b"] }],
          input: [logs],
          opal: "x",
          stageId: "s",
          opalVersion: OpalVersion.V20210101,
          description: "d",
          icon: "i",
        },
        readFile,
      }),
    ).toThrow(
      "--file already contains the request, so it cannot be combined with --label, --description, --icon, --object-tag, --opal, --input, --stage-id, --opal-version.",
    );
    expect(readFile).not.toHaveBeenCalled();
  });

  test("allows --dry-run with --file", () => {
    expect(() =>
      createWith({ flags: { file: "-", dryRun: true }, content: fileRequest }),
    ).not.toThrow();
  });

  test("rejects fields a create request does not take, such as view output", () => {
    expect(() =>
      createFromFile({ ...fileRequest, id: "1", fieldList: [] }),
    ).toThrow(
      "--file has fields the request does not accept: id, fieldList. Allowed: label, description, icon, objectTags, definition, storage, iceberg. Output of `observe dataset view --json`",
    );
  });

  test.each([
    [{ definition: {} }],
    [{ label: "", definition: {} }],
    [{ label: "  ", definition: {} }],
    [{ label: 3, definition: {} }],
  ])("requires a label: %p", (content) => {
    expect(() => createFromFile(content)).toThrow(
      '--file must contain a "label"',
    );
  });

  test.each([[{ label: "L" }], [{ label: "L", definition: [] }]])(
    "requires a definition object: %p",
    (content) => {
      expect(() => createFromFile(content)).toThrow(
        '--file must contain a "definition" object.',
      );
    },
  );

  test("Iceberg storage needs a storage integration", () => {
    for (const iceberg of [undefined, null, {}, { externalWrite: false }]) {
      expect(() =>
        createFromFile({ ...fileRequest, storage: "Iceberg", iceberg }),
      ).toThrow('"storage": "Iceberg", which needs "iceberg"');
    }
    expect(() =>
      createFromFile({
        ...fileRequest,
        storage: "Iceberg",
        iceberg: { storageIntegrationId: "9" },
      }),
    ).not.toThrow();
  });

  test("iceberg needs Iceberg storage", () => {
    for (const storage of [undefined, "Native"]) {
      expect(() =>
        createFromFile({
          ...fileRequest,
          storage,
          iceberg: { storageIntegrationId: "9" },
        }),
      ).toThrow('--file sets "iceberg", which needs "storage": "Iceberg".');
    }
    expect(() =>
      createFromFile({ ...fileRequest, storage: "Native", iceberg: null }),
    ).not.toThrow();
  });
});

describe("buildUpdateBody from flags", () => {
  test("sends only the flags given", () => {
    expect(updateWith({ flags: { label: "Logs/renamed" } })).toEqual({
      label: "Logs/renamed",
    });
    expect(
      updateWith({
        flags: { description: "d", icon: "i", objectTag: [{ a: ["b"] }] },
      }),
    ).toEqual({ description: "d", icon: "i", objectTags: { a: ["b"] } });
  });

  test("--clear-* sends null, and {} for object tags", () => {
    expect(
      updateWith({
        flags: {
          clearDescription: true,
          clearIcon: true,
          clearObjectTags: true,
        },
      }),
    ).toEqual({ description: null, icon: null, objectTags: {} });
  });

  test.each([
    [{ description: "d", clearDescription: true }, "--description"],
    [{ icon: "i", clearIcon: true }, "--icon"],
    [{ objectTag: [{ a: ["b"] }], clearObjectTags: true }, "--object-tag"],
  ])("refuses a value with its --clear-* flag: %p", (flags, name) => {
    expect(() => updateWith({ flags })).toThrow(
      `${name} and --clear-${name.slice(2)}`,
    );
  });

  test("--opal replaces the definition, with the other definition flags", () => {
    expect(
      updateWith({
        flags: {
          label: "L",
          opal: "filter true",
          input: [logs],
          stageId: "main",
        },
      }),
    ).toEqual({
      label: "L",
      definition: {
        type: DatasetDefinitionType.Opal,
        opal: {
          outputStage: "main",
          stages: [{ id: "main", pipeline: ["filter true"], inputs: [logs] }],
        },
      },
    });
  });

  test.each([
    [{ input: [logs] }, "--input needs --opal"],
    [{ stageId: "s" }, "--stage-id needs --opal"],
    [{ opalVersion: OpalVersion.V20260930 }, "--opal-version needs --opal"],
    [
      { input: [logs], stageId: "s", label: "L" },
      "--input, --stage-id need --opal",
    ],
  ])(
    "refuses definition flags without --opal: %p",
    (flags: UpdateBodyFlags, message) => {
      expect(() => updateWith({ flags })).toThrow(message);
    },
  );

  test("rejects an input name given twice", () => {
    expect(() =>
      updateWith({ flags: { opal: "x", input: [logs, logs] } }),
    ).toThrow("--input names logs more than once");
  });

  test("refuses an empty update", () => {
    expect(() => updateWith({ flags: {} })).toThrow("Nothing to update.");
    // --no-clear-description and friends are not changes.
    expect(() =>
      updateWith({
        flags: { clearDescription: false, clearObjectTags: false },
      }),
    ).toThrow("Nothing to update.");
  });

  test("--compute-discarded-data requires --dry-run", () => {
    expect(() =>
      updateWith({ flags: { label: "L", computeDiscardedData: true } }),
    ).toThrow("--compute-discarded-data requires --dry-run");
  });
});

describe("buildUpdateBody from --file", () => {
  test("sends the patch as given, nulls included", () => {
    const patch: DatasetUpdateRequest = {
      description: null,
      icon: null,
      definition: {
        type: DatasetDefinitionType.Opal,
        opal: {
          outputStage: "stage",
          stages: [{ id: "stage", pipeline: ["filter true"], inputs: [logs] }],
          ui: null,
        },
      },
    };
    expect(updateFromFile(patch)).toEqual(patch);
  });

  test("names every body flag combined with --file", () => {
    expect(() =>
      updateWith({
        flags: {
          file: "p.json",
          clearDescription: true,
          clearIcon: true,
          clearObjectTags: true,
          opal: "x",
        },
      }),
    ).toThrow(
      "cannot be combined with --clear-description, --clear-icon, --clear-object-tags, --opal.",
    );
  });

  test("refuses storage and iceberg, which cannot change", () => {
    expect(() => updateFromFile({ label: "L", storage: "Native" })).toThrow(
      "--file sets storage, which cannot be changed after a dataset is created. Remove it from the patch.",
    );
    expect(() => updateFromFile({ storage: "Iceberg", iceberg: {} })).toThrow(
      "--file sets storage and iceberg, which cannot be changed",
    );
  });

  test("refuses fields a patch does not take, such as view output", () => {
    expect(() =>
      updateFromFile({ label: "L", id: "1", kind: "Event" }),
    ).toThrow(
      "--file has fields the request does not accept: id, kind. Allowed: label, description, icon, objectTags, definition. The file is a JSON Merge Patch.",
    );
  });

  test.each(["label", "objectTags", "definition"])(
    "refuses null for %s",
    (field) => {
      expect(() => updateFromFile({ [field]: null })).toThrow(
        `--file sets "${field}" to null, which the API rejects.`,
      );
    },
  );

  test("refuses a definition that is not an object", () => {
    expect(() => updateFromFile({ definition: [] })).toThrow(
      '--file "definition" must be an object.',
    );
  });

  test("refuses an empty patch", () => {
    expect(() => updateFromFile({})).toThrow(
      "--file contains no fields to update.",
    );
  });
});

describe("formatChangeImpact", () => {
  test("has nothing to say about an empty impact", () => {
    expect(formatChangeImpact({ impact: impactStub() })).toEqual([]);
  });

  test("lists affected datasets by label when known", () => {
    expect(
      formatChangeImpact({
        impact: impactStub({
          affectedDatasets: [
            { id: "1", record: { label: "Logs/a" } as never },
            { id: "2" },
            { id: "0" },
          ],
        }),
      }),
    ).toEqual([
      "Affected datasets (3):",
      "  Logs/a (1)",
      "  2",
      "  (new dataset)",
    ]);
  });

  test("caps long lists", () => {
    const lines = formatChangeImpact({
      impact: impactStub({
        affectedDatasets: Array.from({ length: 5 }, (_, i) => ({
          id: String(i + 1),
        })),
      }),
      limit: 2,
    });
    expect(lines).toEqual([
      "Affected datasets (5):",
      "  1",
      "  2",
      "  ... and 3 more",
    ]);
  });

  test("describes dependency errors, including redacted ones", () => {
    const error = {
      type: "compilation_error",
      location: "rebuild",
      time: "2026-01-01T00:00:00Z",
    };
    expect(
      formatChangeImpact({
        impact: impactStub({
          dependencyErrors: [
            {
              ...error,
              dataset: { id: "5" },
              message: "unknown column x",
              hasExistingError: false,
            },
            {
              ...error,
              dataset: { id: "6" },
              message: "bad",
              hasExistingError: true,
            },
            {
              ...error,
              dataset: { id: "0" },
              message: "restricted dataset",
              hasExistingError: false,
            },
          ],
        }),
      }),
    ).toEqual([
      "Downstream compilation errors after the change (3); this does not block the change:",
      "  5: unknown column x",
      "  6: bad (already failing)",
      "  A dataset you cannot view",
    ]);
  });

  test.each([[undefined], ["update" as const], ["delete" as const]])(
    "an empty discardedData for %p covers only datasets the caller can view",
    (operation) => {
      expect(
        formatChangeImpact({
          impact: impactStub({ discardedData: [] }),
          operation,
        }),
      ).toEqual([
        "No data in datasets you can view is predicted to be discarded.",
      ]);
    },
  );

  test("an empty discardedData for a create means nothing is discarded", () => {
    expect(
      formatChangeImpact({
        impact: impactStub({ discardedData: [] }),
        operation: "create",
      }),
    ).toEqual(["No existing data would be discarded."]);
  });

  test("says nothing about discarded data that was not computed", () => {
    expect(
      formatChangeImpact({
        impact: impactStub({ discardedData: null }),
        operation: "update",
      }),
    ).toEqual([]);
  });

  test("lists discarded data", () => {
    expect(
      formatChangeImpact({
        impact: impactStub({
          discardedData: [
            {
              dataset: { id: "7" },
              size: 1536,
              windows: [
                {
                  startTime: "2026-01-01T00:00:00Z",
                  endTime: "2026-01-02T00:00:00Z",
                },
              ],
            },
            { dataset: { id: "8" }, size: null, windows: [] },
            { dataset: { id: "9" }, size: 12, windows: [] },
          ],
        }),
      }),
    ).toEqual([
      "Data that would be discarded (3):",
      "  7: 1.5 KiB, 2026-01-01T00:00:00Z to 2026-01-02T00:00:00Z",
      "  8: unknown size",
      "  9: 12 B",
    ]);
  });
});
