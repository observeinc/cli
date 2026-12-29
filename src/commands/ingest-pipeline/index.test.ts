import { afterEach, describe, expect, test } from "bun:test";
import { run } from "@stricli/core";
import { app } from "../../app";
import { buildContext } from "../../context";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { PipelineInputSchemaType } from "../../rest/generated";
import { createMockContext } from "../../test-helpers";
import { ingestPipelineRoutes } from "./index";
import { specRoutes } from "./spec";
import { createCommand } from "./spec/create";
import { deleteCommand } from "./spec/delete";
import { listCommand } from "./spec/list";
import { updateCommand } from "./spec/update";
import { viewCommand } from "./spec/view";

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
  });

  const { OtelLogs } = PipelineInputSchemaType;
  test.each([
    ["list", listCommand, [{ limit: 100 }]],
    ["view", viewCommand, [{}, "41100005"]],
    ["create", createCommand, [{ name: "app/a", inputSchemaType: OtelLogs }]],
    ["update", updateCommand, [{ name: "app/a" }, "41100005"]],
    ["delete", deleteCommand, [{ yes: true }, "41100005"]],
  ] as const)(
    "spec %s is experimental and refuses to run without the env var",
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

describe("ingest-pipeline spec arguments", () => {
  async function runCli(args: string[]) {
    const { process: mockProcess, stderr, getExitCode } = createMockContext();
    await run(
      app,
      ["ingest-pipeline", "spec", ...args],
      buildContext(mockProcess as unknown as NodeJS.Process),
    );
    return { stderr: stderr.join(""), exitCode: getExitCode() };
  }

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
    const { stderr, exitCode } = await runCli(args);
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain(message);
    expect(stderr).not.toContain(EXPERIMENTAL_ENV_VAR);
  });
});
