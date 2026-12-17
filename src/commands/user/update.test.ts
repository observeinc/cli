import { beforeEach, describe, expect, mock, test } from "bun:test";
import { ExitCode, run } from "@stricli/core";
import { app } from "../../app";
import { buildContext } from "../../context";
import { EXPERIMENTAL_ENV_VAR } from "../../lib/experimental";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { updateUser } from "../../rest/user/update-user";
import {
  ResponseError,
  type User,
  UsersKind,
  UsersStatus,
  UsersUpdateStatus,
} from "../../rest/generated";
import { buildUpdateUserBody, update, UpdateUserFlagError } from "./update";

suppressAnsiColor();

const userStub: User = {
  id: "42",
  kind: UsersKind.User,
  email: "ada@example.com",
  label: "Ada Lovelace",
  status: UsersStatus.Active,
  expiresAt: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-02T00:00:00Z",
};

const config = {
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
};

const loadConfigMock = mock(() => config);
const updateUserMock = mock<typeof updateUser>();
const deps = { loadConfig: loadConfigMock, updateUser: updateUserMock };

const expiresAt = "2027-01-01T00:00:00Z";

function expectFlagErrorCode(flags: Parameters<typeof buildUpdateUserBody>[0]) {
  try {
    buildUpdateUserBody(flags);
  } catch (e) {
    expect(e).toBeInstanceOf(UpdateUserFlagError);
    return (e as UpdateUserFlagError).code;
  }
  throw new Error("expected buildUpdateUserBody to throw");
}

async function runUpdate(
  flags: Parameters<typeof update>[0],
  testDeps: Parameters<typeof update>[2] = deps,
  id: string = userStub.id,
) {
  const mockContext = createMockContext();
  await update.call(mockContext.context, flags, id, testDeps);
  return {
    stdout: mockContext.stdout.join(""),
    stderr: mockContext.stderr.join(""),
    exitCode: mockContext.getExitCode(),
  };
}

function apiError(status: number) {
  return new ResponseError(
    new Response(JSON.stringify({ type: "invalid", message: "bad" }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

describe("buildUpdateUserBody", () => {
  test("builds a body from --label alone", () => {
    expect(buildUpdateUserBody({ label: "Ada" })).toStrictEqual({
      label: "Ada",
    });
  });

  test("builds a body from --status alone", () => {
    expect(
      buildUpdateUserBody({ status: UsersUpdateStatus.Disabled }),
    ).toStrictEqual({ status: UsersUpdateStatus.Disabled });
  });

  test("builds a body from --expires-at alone", () => {
    expect(buildUpdateUserBody({ expiresAt })).toStrictEqual({ expiresAt });
  });

  test("--clear-expires-at sends expiresAt: null", () => {
    expect(buildUpdateUserBody({ clearExpiresAt: true })).toStrictEqual({
      expiresAt: null,
    });
  });

  test("combines every provided field", () => {
    expect(
      buildUpdateUserBody({
        label: "Ada",
        status: UsersUpdateStatus.Active,
        expiresAt,
      }),
    ).toStrictEqual({
      label: "Ada",
      status: UsersUpdateStatus.Active,
      expiresAt,
    });
  });

  test("combines --clear-expires-at with other fields", () => {
    expect(
      buildUpdateUserBody({ label: "Ada", clearExpiresAt: true }),
    ).toStrictEqual({ label: "Ada", expiresAt: null });
  });

  test("an explicit false --clear-expires-at is not a provided field", () => {
    expect(
      buildUpdateUserBody({ label: "Ada", clearExpiresAt: false }),
    ).toStrictEqual({ label: "Ada" });
  });

  test("rejects --expires-at together with --clear-expires-at", () => {
    expect(expectFlagErrorCode({ expiresAt, clearExpiresAt: true })).toBe(
      "conflicting-expires-at",
    );
  });

  test.each([[{}], [{ json: true }], [{ clearExpiresAt: false }]])(
    "rejects %o as an empty update",
    (flags) => {
      expect(expectFlagErrorCode(flags)).toBe("empty-update");
    },
  );
});

describe("user update", () => {
  // Reset (not just clear) so a queued mockImplementationOnce never leaks across tests.
  beforeEach(() => {
    updateUserMock.mockReset();
    updateUserMock.mockImplementation(() => Promise.resolve(userStub));
    loadConfigMock.mockReset();
    loadConfigMock.mockImplementation(() => config);
  });

  test("sends the merge-patch body for the id and prints the user's email and id", async () => {
    const { stdout, exitCode } = await runUpdate({
      status: UsersUpdateStatus.Active,
    });
    expect(exitCode).toBeUndefined();
    expect(updateUserMock).toHaveBeenCalledTimes(1);
    const call = updateUserMock.mock.calls[0]![0];
    expect(call.id).toBe(userStub.id);
    expect(call.body).toStrictEqual({ status: UsersUpdateStatus.Active });
    expect(call.config).toBe(config);
    // The id and email are the data printed for the user; only their presence is
    // asserted, not the sentence around them.
    expect(stdout).toContain(userStub.id);
    expect(stdout).toContain(userStub.email!);
  });

  test("falls back to the label when the user has no email", async () => {
    updateUserMock.mockImplementationOnce(() =>
      Promise.resolve({ ...userStub, email: null }),
    );
    const { stdout } = await runUpdate({ label: "Ada" });
    // With no email the label is the identifying value printed; wording is not asserted.
    expect(stdout).toContain(userStub.label);
    expect(stdout).toContain(userStub.id);
  });

  test("--clear-expires-at sends expiresAt: null to the API", async () => {
    await runUpdate({ clearExpiresAt: true });
    expect(updateUserMock.mock.calls[0]![0].body).toStrictEqual({
      expiresAt: null,
    });
  });

  test("--json prints only the user as JSON", async () => {
    const { stdout, stderr, exitCode } = await runUpdate({
      label: "Ada",
      json: true,
    });
    // JSON.parse throws if a muted status line such as "Updating user..." leaked.
    expect(JSON.parse(stdout)).toEqual(userStub);
    expect(stderr).toBe("");
    expect(exitCode).toBeUndefined();
  });

  test("an empty update fails without loading config or calling the API", async () => {
    const { stdout, stderr, exitCode } = await runUpdate({});
    expect(exitCode).toBe(1);
    expect(stderr).not.toBe("");
    expect(stdout).toBe("");
    expect(loadConfigMock).not.toHaveBeenCalled();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  test("conflicting expiry flags fail before loading config", async () => {
    const { exitCode } = await runUpdate({ expiresAt, clearExpiresAt: true });
    expect(exitCode).toBe(1);
    expect(loadConfigMock).not.toHaveBeenCalled();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  test("a loadConfig failure sets the exit code without calling the API", async () => {
    const { stderr, exitCode } = await runUpdate(
      { label: "Ada" },
      {
        ...deps,
        loadConfig: () => {
          throw new Error("no config");
        },
      },
    );
    expect(exitCode).toBe(1);
    // The injected error's own message must reach stderr unchanged.
    expect(stderr).toContain("no config");
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  // A distinctive id so the check cannot pass by matching unrelated output.
  const missingId = "usr-missing-7f3";

  test("a 404 reports the user id and sets the exit code", async () => {
    updateUserMock.mockImplementationOnce(() => Promise.reject(apiError(404)));
    const { stderr, exitCode } = await runUpdate(
      { label: "Ada" },
      deps,
      missingId,
    );
    expect(exitCode).toBe(1);
    // The missing id is what the user acts on; the wording around it is not asserted.
    expect(stderr).toContain(missingId);
  });

  test("--json keeps stdout empty on a 404", async () => {
    updateUserMock.mockImplementationOnce(() => Promise.reject(apiError(404)));
    const { stdout, stderr, exitCode } = await runUpdate(
      { label: "Ada", json: true },
      deps,
      missingId,
    );
    expect(exitCode).toBe(1);
    expect(stderr).toContain(missingId);
    expect(stdout).toBe("");
  });

  // "HTTP <status>" is the status line formatApiError emits, so it identifies the
  // API error without asserting on the surrounding message.
  test.each([400, 409])(
    "an HTTP %d API error sets the exit code",
    async (status) => {
      updateUserMock.mockImplementationOnce(() =>
        Promise.reject(apiError(status)),
      );
      const { stderr, exitCode } = await runUpdate({ label: "Ada" });
      expect(updateUserMock).toHaveBeenCalledTimes(1);
      expect(exitCode).toBe(1);
      expect(stderr).toContain(`HTTP ${status}`);
    },
  );

  test("--json keeps stdout empty on an API error", async () => {
    updateUserMock.mockImplementationOnce(() => Promise.reject(apiError(400)));
    const { stdout, stderr, exitCode } = await runUpdate({
      label: "Ada",
      json: true,
    });
    expect(exitCode).toBe(1);
    expect(stderr).not.toBe("");
    expect(stdout).toBe("");
  });
});

/**
 * Run the real app against a fake process so stricli's own argument errors are
 * observable. A rejected invocation never reaches the command, so no config,
 * network, or experimental gate is involved.
 */
async function runCli(args: string[]) {
  let stderr = "";
  const fakeProcess = {
    stdout: { write: () => true },
    stderr: {
      write: (text: string) => {
        stderr += text;
        return true;
      },
    },
    env: {},
    exitCode: undefined as number | undefined,
  } as unknown as NodeJS.Process;
  await run(app, args, buildContext(fakeProcess));
  return { stderr, exitCode: fakeProcess.exitCode };
}

describe("user update argument parsing", () => {
  test.each([
    ["an unknown --status", ["user", "update", "42", "--status", "Bogus"]],
    ["a missing userId", ["user", "update", "--label", "Ada"]],
  ])("rejects %s before running the command", async (_case, args) => {
    const { stderr, exitCode } = await runCli(args);
    expect(exitCode).toBe(ExitCode.InvalidArgument);
    // Had parsing succeeded, the experimental gate would have named its env var
    // (the env is empty), so its absence shows stricli rejected the input.
    expect(stderr).not.toContain(EXPERIMENTAL_ENV_VAR);
  });
});
