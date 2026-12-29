import { afterEach, describe, expect, test } from "bun:test";
import { run } from "@stricli/core";
import { app } from "../../app";
import { buildContext } from "../../context";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { PipelineInputSchemaType } from "../../rest/generated";
import { createMockContext } from "../../test-helpers";
import { ingestPipelineRoutes } from "./index";
import { previewCommand } from "./preview";
import { specRoutes } from "./spec";
import { createCommand } from "./spec/create";
import { deleteCommand } from "./spec/delete";
import { listCommand } from "./spec/list";
import { updateCommand } from "./spec/update";
import { viewCommand } from "./spec/view";
import { versionRoutes } from "./version";
import { createCommand as createVersionCommand } from "./version/create";
import { deleteCommand as deleteVersionCommand } from "./version/delete";
import { listCommand as listVersionsCommand } from "./version/list";
import { viewCommand as viewVersionCommand } from "./version/view";

describe("ingest-pipeline experimental gate", () => {
  const previous = process.env[EXPERIMENTAL_ENV_VAR];
  afterEach(() => {
    if (previous === undefined)
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    else process.env[EXPERIMENTAL_ENV_VAR] = previous;
  });

  test("the groups are experimental", () => {
    expect(isExperimental(ingestPipelineRoutes)).toBe(true);
    expect(isExperimental(specRoutes)).toBe(true);
    expect(isExperimental(versionRoutes)).toBe(true);
  });

  const { OtelLogs } = PipelineInputSchemaType;
  test.each([
    ["spec list", listCommand, [{ limit: 100 }]],
    ["spec view", viewCommand, [{}, "41100005"]],
    [
      "spec create",
      createCommand,
      [{ name: "app/a", inputSchemaType: OtelLogs }],
    ],
    ["spec update", updateCommand, [{ name: "app/a" }, "41100005"]],
    ["spec delete", deleteCommand, [{ yes: true }, "41100005"]],
    ["version list", listVersionsCommand, [{ limit: 100 }, "41100005"]],
    ["version view", viewVersionCommand, [{}, "41100005", "41200007"]],
    [
      "version create",
      createVersionCommand,
      [{ version: "1.0.0", file: "stages.json" }, "41100005"],
    ],
    [
      "version delete",
      deleteVersionCommand,
      [{ yes: true }, "41100005", "41200007"],
    ],
    [
      "preview",
      previewCommand,
      [{ versionId: "41200007", sourceDatasetId: "41000001" }],
    ],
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

async function runCli(args: string[]) {
  const {
    process: mockProcess,
    stdout,
    stderr,
    getExitCode,
  } = createMockContext();
  await run(
    app,
    ["ingest-pipeline", ...args],
    buildContext(mockProcess as unknown as NodeJS.Process),
  );
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline spec arguments", () => {
  test.each([
    [["view", "../bindings"], "../bindings"],
    [["view", ""], 'Invalid ID: ""'],
    [["update", "4x", "--name", "app/a"], "4x"],
    [["delete", "0", "--yes"], 'Invalid ID: "0"'],
    [["create", "--input-schema-type", "Any"], "name"],
    [["create", "--name", "app/a"], "input-schema-type"],
    [["create", "--name", "app/a", "--input-schema-type", "Xml"], "OtelLogs"],
    [["list", "--limit", "0"], "between 1 and 1000"],
    [["list", "--limit", "1001"], "between 1 and 1000"],
    [["list", "--offset=-1"], "non-negative"],
    [["list", "--sort", "versionCount"], "Invalid sort field"],
    [["list", "--fields", "id,stages"], 'Invalid field: "stages"'],
    [["list", "--format", "xml"], "json"],
    [["list", "-f", 'name == "a"'], "-f"],
  ])("rejects %j", async (args, message) => {
    const { stderr, exitCode } = await runCli(["spec", ...args]);
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain(message);
    expect(stderr).not.toContain(EXPERIMENTAL_ENV_VAR);
  });
});

describe("ingest-pipeline version and preview arguments", () => {
  const create = ["version", "create", "41100005"];
  test.each([
    [["version", "list"], "specId"],
    [["version", "list", "../bindings"], "../bindings"],
    [["version", "list", "5", "--limit", "1001"], "between 1 and 1000"],
    [["version", "list", "5", "--sort", "name"], "Invalid sort field"],
    [["version", "list", "5", "--fields", "stages"], "Invalid field"],
    [["version", "list", "5", "-f", 'version == "1"'], "-f"],
    [["version", "view", "41100005"], "versionId"],
    [["version", "view", "41100005", "4x"], "4x"],
    [["version", "delete", "41100005", "0", "--yes"], 'Invalid ID: "0"'],
    [[...create, "--file", "stages.json"], "version"],
    [[...create, "--version", "1.0.0"], "file"],
    [["preview", "--source-dataset-id", "4x"], "4x"],
    [["preview", "--binding-id", ""], 'Invalid ID: ""'],
    [["preview", "--version-id", "1.0.0"], "1.0.0"],
    [["preview", "--sample-size", "0"], "between 1 and 500"],
    [["preview", "--sample-size", "501"], "between 1 and 500"],
    [["preview", "-v", "secret"], "-v"],
  ])("rejects %j", async (args, message) => {
    const { stderr, exitCode } = await runCli(args);
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain(message);
    expect(stderr).not.toContain(EXPERIMENTAL_ENV_VAR);
  });

  test("--version of `version create` is not the version flag of the CLI", async () => {
    const { stdout, stderr } = await runCli([
      ...create,
      "--version",
      "1.0.0",
      "--file",
      "stages.json",
    ]);
    // The command itself ran: it is the experimental gate that stopped it.
    expect(stderr).toContain(EXPERIMENTAL_ENV_VAR);
    expect(stdout).toBe("");
  });

  test("preview accepts --value more than once", async () => {
    const values = ["--value", "api", "--value", "web"];
    const { stderr } = await runCli(["preview", "--field", "a", ...values]);
    expect(stderr).toContain(EXPERIMENTAL_ENV_VAR);
  });
});
