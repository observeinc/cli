import { beforeEach, describe, expect, mock, test } from "bun:test";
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
  test.each([
    [{ label: "Ada" }],
    [{ status: UsersUpdateStatus.Disabled }],
    [{ expiresAt }],
    [{ label: "Ada", status: UsersUpdateStatus.Active, expiresAt }],
  ])("sends only the fields passed in %o", (flags) => {
    expect(buildUpdateUserBody(flags)).toStrictEqual(flags);
  });

  test("--clear-expires-at sends expiresAt: null", () => {
    expect(
      buildUpdateUserBody({ label: "Ada", clearExpiresAt: true }),
    ).toStrictEqual({ label: "Ada", expiresAt: null });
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
    expect(stdout).toContain(userStub.id);
    expect(stdout).toContain(userStub.email!);
  });

  test("falls back to the label when the user has no email", async () => {
    updateUserMock.mockImplementationOnce(() =>
      Promise.resolve({ ...userStub, email: null }),
    );
    const { stdout } = await runUpdate({ label: "Ada" });
    expect(stdout).toContain(userStub.label);
    expect(stdout).toContain(userStub.id);
  });

  test("--json prints only the user as JSON", async () => {
    const { stdout, stderr, exitCode } = await runUpdate({
      label: "Ada",
      json: true,
    });
    // JSON.parse throws if a muted status line such as "Updating userStub..." leaked.
    expect(JSON.parse(stdout)).toEqual(userStub);
    expect(stderr).toBe("");
    expect(exitCode).toBeUndefined();
  });

  test.each([[{}], [{ expiresAt, clearExpiresAt: true }]])(
    "invalid flags %o fail without loading config or calling the API",
    async (flags) => {
      const { stdout, stderr, exitCode } = await runUpdate(flags);
      expect(exitCode).toBe(1);
      expect(stderr).not.toBe("");
      expect(stdout).toBe("");
      expect(loadConfigMock).not.toHaveBeenCalled();
      expect(updateUserMock).not.toHaveBeenCalled();
    },
  );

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
