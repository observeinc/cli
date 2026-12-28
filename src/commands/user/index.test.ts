import { afterEach, describe, expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { userRoutes } from "./index";
import { createCommand } from "./create";
import { resendInvitationCommand } from "./resend-invitation";
import { updateCommand } from "./update";

describe("user routes", () => {
  const previous = process.env[EXPERIMENTAL_ENV_VAR];
  afterEach(() => {
    if (previous === undefined)
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
    else process.env[EXPERIMENTAL_ENV_VAR] = previous;
  });

  test("the route group and every user command are marked experimental", () => {
    expect(isExperimental(userRoutes)).toBe(true);
    expect(isExperimental(createCommand)).toBe(true);
    expect(isExperimental(updateCommand)).toBe(true);
    expect(isExperimental(resendInvitationCommand)).toBe(true);
  });

  test.each([
    ["create", createCommand, [{ email: "a@b.co", label: "Abc" }]],
    ["update", updateCommand, [{ label: "Abc" }, "42"]],
    ["resend-invitation", resendInvitationCommand, [{}, "42"]],
  ] as const)(
    "the loaded %s command refuses to run without the env var",
    async (_name, command, args) => {
      Reflect.deleteProperty(process.env, EXPERIMENTAL_ENV_VAR);
      const action = await command.loader();
      if (typeof action !== "function") throw new Error("expected a function");
      const { context, stderr, getExitCode } = createMockContext();
      // The commands take different arguments, so apply each row's tuple.
      await Reflect.apply(action, context, args);
      expect(getExitCode()).toBe(1);
      // The env var name is the contract users must act on; the surrounding sentence is not asserted.
      expect(stderr.join("")).toContain(EXPERIMENTAL_ENV_VAR);
    },
  );
});
