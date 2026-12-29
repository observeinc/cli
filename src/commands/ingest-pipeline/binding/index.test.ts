import { afterEach, describe, expect, test } from "bun:test";
import { run } from "@stricli/core";
import { app } from "../../../app";
import { buildContext } from "../../../context";
import {
  EXPERIMENTAL_ENV_VAR,
  isExperimental,
} from "../../../lib/experimental";
import { createMockContext } from "../../../test-helpers";
import { bindingRoutes } from "./index";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { listCommand } from "./list";
import { updateCommand } from "./update";
import { viewCommand } from "./view";

describe("ingest-pipeline binding experimental gate", () => {
  const previous = process.env[EXPERIMENTAL_ENV_VAR];
  afterEach(() => {
    if (previous === undefined)
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    else process.env[EXPERIMENTAL_ENV_VAR] = previous;
  });

  test("the group is experimental", () => {
    expect(isExperimental(bindingRoutes)).toBe(true);
  });

  const CREATE_FLAGS = {
    label: "a",
    versionId: "1",
    field: "a",
    value: ["a"],
    datasetId: "1",
  };
  test.each([
    ["list", listCommand, [{ limit: 100 }]],
    ["view", viewCommand, [{}, "41300001"]],
    ["create", createCommand, [CREATE_FLAGS]],
    ["update", updateCommand, [{ label: "a" }, "41300001"]],
    ["delete", deleteCommand, [{ yes: true }, "41300001"]],
  ] as const)(
    "%s is experimental and refuses to run without the env var",
    async (_name, command, args) => {
      expect(isExperimental(command)).toBe(true);
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
      const action = await command.loader();
      if (typeof action !== "function") throw new Error("expected a function");
      const { context, stderr, getExitCode } = createMockContext();
      await Reflect.apply(action, context, args);
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain(EXPERIMENTAL_ENV_VAR);
    },
  );
});

describe("ingest-pipeline binding arguments", () => {
  const CREATE = {
    "--label": "a",
    "--version-id": "1",
    "--field": "a",
    "--value": "a",
    "--dataset-id": "1",
  };
  const createWithout = (name: keyof typeof CREATE) => [
    "create",
    ...Object.entries(CREATE)
      .filter(([flag]) => flag !== name)
      .flat(),
  ];

  test.each([
    [["view", "../specs"], 'Invalid ID: "../specs"'],
    [["update", "4x", "--label", "a"], 'Invalid ID: "4x"'],
    [["update", "1", "--version-id", "1.0.0"], 'Invalid ID: "1.0.0"'],
    [["update", "1", "--dataset-id", "x"], 'Invalid ID: "x"'],
    [["update", "1", "--raw-copy-dataset-id", "0"], 'Invalid ID: "0"'],
    [["delete", "0", "--yes"], 'Invalid ID: "0"'],
    [createWithout("--label"), "label"],
    [createWithout("--version-id"), "version-id"],
    [createWithout("--field"), "field"],
    [createWithout("--value"), "value"],
    [createWithout("--dataset-id"), "dataset-id"],
    [[...createWithout("--version-id"), "--version-id", "a/b"], '"a/b"'],
    [[...createWithout("--dataset-id"), "--dataset-id", "-1"], "dataset-id"],
    [["list", "--limit", "0"], "between 1 and 1000"],
    [["list", "--limit", "1001"], "between 1 and 1000"],
    [["list", "--offset=-1"], "non-negative"],
    [["list", "--sort", "state"], "Invalid sort field"],
    [["list", "--fields", "id,routes"], 'Invalid field: "routes"'],
    [["list", "--format", "xml"], "json"],
    [["list", "-f", "enabled"], "-f"],
    [["update", "1", "-v", "a"], "-v"],
  ])("rejects %j", async (args, message) => {
    const { process: mockProcess, stderr, getExitCode } = createMockContext();
    await run(
      app,
      ["ingest-pipeline", "binding", ...args],
      buildContext(mockProcess as unknown as NodeJS.Process),
    );
    expect(getExitCode()).not.toBe(0);
    expect(stderr.join("")).toContain(message);
    expect(stderr.join("")).not.toContain(EXPERIMENTAL_ENV_VAR);
  });
});
