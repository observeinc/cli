import { afterEach, describe, expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { userRoutes } from "./index";
import { createCommand } from "./create";
import { updateCommand } from "./update";

describe("user routes", () => {
  const previous = process.env[EXPERIMENTAL_ENV_VAR];
  afterEach(() => {
    if (previous === undefined)
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    else process.env[EXPERIMENTAL_ENV_VAR] = previous;
  });

  test("the route group, create and update are all marked experimental", () => {
    expect(isExperimental(userRoutes)).toBe(true);
    expect(isExperimental(createCommand)).toBe(true);
    expect(isExperimental(updateCommand)).toBe(true);
  });

  test("the loaded create command refuses to run without the env var", async () => {
    Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    const action = await createCommand.loader();
    if (typeof action !== "function") throw new Error("expected a function");
    const { context, stderr, getExitCode } = createMockContext();
    await action.call(context, { email: "a@b.co", label: "Abc" });
    expect(getExitCode()).toBe(1);
    // The env var name is the contract users must act on; the surrounding sentence is not asserted.
    expect(stderr.join("")).toContain(EXPERIMENTAL_ENV_VAR);
  });

  test("the loaded update command refuses to run without the env var", async () => {
    Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    const action = await updateCommand.loader();
    if (typeof action !== "function") throw new Error("expected a function");
    const { context, stderr, getExitCode } = createMockContext();
    await action.call(context, { label: "Abc" }, "42");
    expect(getExitCode()).toBe(1);
    // The env var name is the contract users must act on; the surrounding sentence is not asserted.
    expect(stderr.join("")).toContain(EXPERIMENTAL_ENV_VAR);
  });
});
