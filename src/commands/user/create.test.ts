import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { createUser } from "../../rest/user/create-user";
import {
  UsersSignInMethod,
  UsersSsoMethod,
  UsersStatus,
} from "../../rest/generated";
import { apiError, configStub, userStub } from "./test-fixtures";
import {
  buildCreateUserBody,
  classifyCreateOutcome,
  create,
  CreateUserFlagError,
} from "./create";

suppressAnsiColor();

const user = userStub({ status: UsersStatus.Created });
const config = configStub;

const loadConfigMock = mock(() => config);
const createUserMock = mock<typeof createUser>();
const deps = { loadConfig: loadConfigMock, createUser: createUserMock };

const inviteFlags = { email: "ada@example.com", label: "Ada Lovelace" };
const ssoFlags = {
  ...inviteFlags,
  signInMethod: UsersSignInMethod.Sso,
  ssoMethod: UsersSsoMethod.Saml,
  ssoIdentity: "ada@idp",
};

function expectFlagErrorCode(flags: Parameters<typeof buildCreateUserBody>[0]) {
  try {
    buildCreateUserBody(flags);
  } catch (e) {
    expect(e).toBeInstanceOf(CreateUserFlagError);
    return (e as CreateUserFlagError).code;
  }
  throw new Error("expected buildCreateUserBody to throw");
}

async function runCreate(
  flags: Parameters<typeof create>[0],
  testDeps: Parameters<typeof create>[1] = deps,
) {
  const mockContext = createMockContext();
  await create.call(mockContext.context, flags, testDeps);
  return {
    stdout: mockContext.stdout.join(""),
    stderr: mockContext.stderr.join(""),
    exitCode: mockContext.getExitCode(),
  };
}

describe("buildCreateUserBody", () => {
  test("defaults to Password and sends only the invite fields", () => {
    expect(buildCreateUserBody(inviteFlags)).toStrictEqual({
      ...inviteFlags,
      signInMethod: UsersSignInMethod.Password,
    });
  });

  test("accepts an explicit Password sign-in method", () => {
    expect(
      buildCreateUserBody({
        ...inviteFlags,
        signInMethod: UsersSignInMethod.Password,
      }),
    ).toStrictEqual({
      ...inviteFlags,
      signInMethod: UsersSignInMethod.Password,
    });
  });

  test("builds an SSO body with method and identity", () => {
    expect(buildCreateUserBody(ssoFlags)).toStrictEqual(ssoFlags);
  });

  test("rejects SSO without a method", () => {
    expect(expectFlagErrorCode({ ...ssoFlags, ssoMethod: undefined })).toBe(
      "sso-fields-missing",
    );
  });

  test("rejects SSO without an identity, or with a blank one", () => {
    expect(expectFlagErrorCode({ ...ssoFlags, ssoIdentity: undefined })).toBe(
      "sso-fields-missing",
    );
    expect(expectFlagErrorCode({ ...ssoFlags, ssoIdentity: "   " })).toBe(
      "sso-fields-missing",
    );
  });

  test("rejects SSO fields on a Password invite", () => {
    expect(
      expectFlagErrorCode({
        ...inviteFlags,
        ssoMethod: UsersSsoMethod.Google,
      }),
    ).toBe("sso-fields-unexpected");
    expect(
      expectFlagErrorCode({ ...inviteFlags, ssoIdentity: "ada@idp" }),
    ).toBe("sso-fields-unexpected");
    expect(expectFlagErrorCode({ ...inviteFlags, ssoIdentity: "" })).toBe(
      "sso-fields-unexpected",
    );
  });
});

describe("classifyCreateOutcome", () => {
  test("a Password user is invited and an SSO user is created", () => {
    expect(
      classifyCreateOutcome({ signInMethod: UsersSignInMethod.Password }),
    ).toBe("invited");
    expect(classifyCreateOutcome({ signInMethod: UsersSignInMethod.Sso })).toBe(
      "created",
    );
  });
});

describe("user create", () => {
  // Reset (not just clear) so a queued mockImplementationOnce never leaks across tests.
  beforeEach(() => {
    createUserMock.mockReset();
    createUserMock.mockImplementation(() => Promise.resolve(user));
    loadConfigMock.mockReset();
    loadConfigMock.mockImplementation(() => config);
  });

  test("sends the invite body to the API and prints the user id", async () => {
    const { stdout, exitCode } = await runCreate(inviteFlags);
    expect(exitCode).toBeUndefined();
    expect(createUserMock.mock.calls[0]![0].body).toStrictEqual({
      ...inviteFlags,
      signInMethod: UsersSignInMethod.Password,
    });
    expect(stdout).toContain(user.id);
  });

  test("sends the SSO body to the API and prints the user id", async () => {
    const { stdout, exitCode } = await runCreate(ssoFlags);
    expect(exitCode).toBeUndefined();
    expect(createUserMock.mock.calls[0]![0].body).toStrictEqual(ssoFlags);
    expect(stdout).toContain(user.id);
  });

  test("renders distinct output for invited and created outcomes", async () => {
    const { stdout: invitedOut } = await runCreate(inviteFlags);
    const { stdout: createdOut } = await runCreate(ssoFlags);
    // Output formatting is the contract: invite and SSO create must read differently; exact wording is not asserted.
    expect(createdOut).not.toBe(invitedOut);
  });

  test("an invite is still reported as an invite when the user comes back Active", async () => {
    const { stdout: inviteOut } = await runCreate(inviteFlags);
    createUserMock.mockImplementationOnce(() =>
      Promise.resolve({ ...user, status: UsersStatus.Active }),
    );
    const { stdout: activeOut } = await runCreate(inviteFlags);
    // Output follows the requested sign-in method, not the returned status; compare outputs rather than pin wording.
    expect(activeOut).toBe(inviteOut);
  });

  test("falls back to the label when the user has no email", async () => {
    createUserMock.mockImplementationOnce(() =>
      Promise.resolve({ ...user, email: null }),
    );
    const { stdout } = await runCreate(inviteFlags);
    expect(stdout).toContain(user.label);
  });

  test("--json prints only the user as JSON", async () => {
    const { stdout } = await runCreate({ ...inviteFlags, json: true });
    expect(JSON.parse(stdout)).toEqual(user);
  });

  test("a validation error sets the exit code without calling the API", async () => {
    const { stdout, stderr, exitCode } = await runCreate({
      ...inviteFlags,
      signInMethod: UsersSignInMethod.Sso,
    });
    expect(exitCode).toBe(1);
    expect(stderr).not.toBe("");
    expect(stdout).toBe("");
    expect(loadConfigMock).not.toHaveBeenCalled();
    expect(createUserMock).not.toHaveBeenCalled();
  });

  test("a loadConfig failure sets the exit code without calling the API", async () => {
    const { stderr, exitCode } = await runCreate(inviteFlags, {
      ...deps,
      loadConfig: () => {
        throw new Error("no config");
      },
    });
    expect(exitCode).toBe(1);
    expect(stderr).toContain("no config");
    expect(createUserMock).not.toHaveBeenCalled();
  });

  test("an API error sets the exit code", async () => {
    createUserMock.mockImplementationOnce(() => Promise.reject(apiError(400)));
    const { stderr, exitCode } = await runCreate(inviteFlags);
    expect(createUserMock).toHaveBeenCalledTimes(1);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("HTTP 400");
  });

  test.each([
    [
      409,
      "user_already_exists",
      "user 41000001 already has a pending invitation for this email; resend it with POST /v1/users/41000001/resend-invitation",
    ],
    [
      500,
      "internal",
      "the user 41000001 was invited, but the invite email could not be queued; resend the invitation with POST /v1/users/41000001/resend-invitation",
    ],
  ])(
    "an HTTP %d that names the resend path suggests the CLI command",
    async (status, type, message) => {
      createUserMock.mockImplementationOnce(() =>
        Promise.reject(apiError(status, type, message)),
      );
      const { stderr, exitCode } = await runCreate(inviteFlags);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("observe user resend-invitation 41000001");
    },
  );

  test("an existing-user conflict without a pending invitation suggests no resend", async () => {
    createUserMock.mockImplementationOnce(() =>
      Promise.reject(
        apiError(
          409,
          "user_already_exists",
          "a user with this email already exists",
        ),
      ),
    );
    const { stderr, exitCode } = await runCreate(inviteFlags);
    expect(exitCode).toBe(1);
    expect(stderr).not.toContain("resend-invitation");
  });

  test("--json keeps stdout empty on an API error", async () => {
    createUserMock.mockImplementationOnce(() => Promise.reject(apiError(400)));
    const { stdout, stderr, exitCode } = await runCreate({
      ...inviteFlags,
      json: true,
    });
    expect(exitCode).toBe(1);
    expect(stderr).toContain("HTTP 400");
    expect(stdout).toBe("");
  });
});
