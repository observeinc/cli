import { afterEach, describe, expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { ReferenceTablesLoadRequestMode } from "../../rest/generated";
import { referenceTableRoutes } from "./index";
import { startCommand } from "./load/start";

describe("reference-table routes", () => {
  const previous = process.env[EXPERIMENTAL_ENV_VAR];
  afterEach(() => {
    if (previous === undefined)
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    else process.env[EXPERIMENTAL_ENV_VAR] = previous;
  });

  test("the whole group is experimental", () => {
    expect(isExperimental(referenceTableRoutes)).toBe(true);
  });

  test("the loaded command refuses to run without the env var", async () => {
    Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    const action = await startCommand.loader();
    if (typeof action !== "function") throw new Error("expected a function");
    const { context, stderr, getExitCode } = createMockContext();
    await action.call(context, {
      mode: ReferenceTablesLoadRequestMode.Create,
      name: "Prices",
      input: ["41000123"],
    });
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(EXPERIMENTAL_ENV_VAR);
  });
});
