import { afterEach, describe, expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { dependentsCommand } from "./dependents";
import { datasetRoutes } from "./index";
import { listCommand } from "./list";
import { updateCommand } from "./update";
import { viewCommand } from "./view";

const writeCommands = [
  ["create", createCommand, []],
  ["update", updateCommand, ["42"]],
  ["delete", deleteCommand, ["42"]],
  ["dependents", dependentsCommand, ["42"]],
] as const;

describe("dataset routes", () => {
  const previous = process.env[EXPERIMENTAL_ENV_VAR];
  afterEach(() => {
    if (previous === undefined)
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    else process.env[EXPERIMENTAL_ENV_VAR] = previous;
  });

  test("the new commands are experimental and the dataset group is not", () => {
    for (const [, command] of writeCommands) {
      expect(isExperimental(command)).toBe(true);
    }
    expect(isExperimental(listCommand)).toBe(false);
    expect(isExperimental(viewCommand)).toBe(false);
    expect(isExperimental(datasetRoutes)).toBe(false);
  });

  test.each(writeCommands)(
    "%s refuses to run without the env var",
    async (_name, command, args) => {
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
      const action = await command.loader();
      if (typeof action !== "function") throw new Error("expected a function");
      const { context, stderr, getExitCode } = createMockContext();
      await (action as (...a: unknown[]) => Promise<void>).call(
        context,
        {},
        ...args,
      );
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain(EXPERIMENTAL_ENV_VAR);
    },
  );
});
