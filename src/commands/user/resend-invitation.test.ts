import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { resendUserInvitation } from "../../rest/user/resend-user-invitation";
import { UsersStatus } from "../../rest/generated";
import { apiError, configStub, userStub } from "./test-fixtures";
import { resendInvitation } from "./resend-invitation";

suppressAnsiColor();

// The API only resends to a pending invite (status Created), so the stub is one.
const user = userStub({ status: UsersStatus.Created });
const config = configStub;

const loadConfigMock = mock(() => config);
const resendUserInvitationMock = mock<typeof resendUserInvitation>();
const deps = {
  loadConfig: loadConfigMock,
  resendUserInvitation: resendUserInvitationMock,
};

async function runResend(
  flags: Parameters<typeof resendInvitation>[0],
  testDeps: Parameters<typeof resendInvitation>[2] = deps,
  id: string = user.id,
) {
  const mockContext = createMockContext();
  await resendInvitation.call(mockContext.context, flags, id, testDeps);
  return {
    stdout: mockContext.stdout.join(""),
    stderr: mockContext.stderr.join(""),
    exitCode: mockContext.getExitCode(),
  };
}

describe("user resend-invitation", () => {
  // Reset (not just clear) so a queued mockImplementationOnce never leaks across tests.
  beforeEach(() => {
    resendUserInvitationMock.mockReset();
    resendUserInvitationMock.mockImplementation(() => Promise.resolve(user));
    loadConfigMock.mockReset();
    loadConfigMock.mockImplementation(() => config);
  });

  test("resends the invitation for the given id and prints the user's email and id", async () => {
    const { stdout, exitCode } = await runResend({});
    expect(exitCode).toBeUndefined();
    expect(resendUserInvitationMock).toHaveBeenCalledTimes(1);
    const call = resendUserInvitationMock.mock.calls[0]![0];
    expect(call.id).toBe(user.id);
    expect(call.config).toBe(config);
    expect(stdout).toContain(user.id);
    expect(stdout).toContain(user.email!);
  });

  test("falls back to the label when the user has no email", async () => {
    resendUserInvitationMock.mockImplementationOnce(() =>
      Promise.resolve({ ...user, email: null }),
    );
    const { stdout } = await runResend({});
    expect(stdout).toContain(user.label);
    expect(stdout).toContain(user.id);
  });

  test("--json prints only the user as JSON", async () => {
    const { stdout, stderr, exitCode } = await runResend({ json: true });
    // JSON.parse throws if a muted status line such as "Resending invitation..." leaked.
    expect(JSON.parse(stdout)).toEqual(user);
    expect(stderr).toBe("");
    expect(exitCode).toBeUndefined();
  });

  test("a loadConfig failure sets the exit code without calling the API", async () => {
    const { stderr, exitCode } = await runResend(
      {},
      {
        ...deps,
        loadConfig: () => {
          throw new Error("no config");
        },
      },
    );
    expect(exitCode).toBe(1);
    expect(stderr).toContain("no config");
    expect(resendUserInvitationMock).not.toHaveBeenCalled();
  });

  // A distinctive id so the check cannot pass by matching unrelated output.
  const missingId = "usr-missing-7f3";

  test("a 404 reports the user id and sets the exit code", async () => {
    resendUserInvitationMock.mockImplementationOnce(() =>
      Promise.reject(apiError(404)),
    );
    const { stderr, exitCode } = await runResend({}, deps, missingId);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(missingId);
  });

  test.each([409, 422])(
    "an HTTP %d API error sets the exit code",
    async (status) => {
      resendUserInvitationMock.mockImplementationOnce(() =>
        Promise.reject(apiError(status)),
      );
      const { stderr, exitCode } = await runResend({});
      expect(resendUserInvitationMock).toHaveBeenCalledTimes(1);
      expect(exitCode).toBe(1);
      expect(stderr).toContain(`HTTP ${status}`);
    },
  );

  test("--json keeps stdout empty on an API error", async () => {
    resendUserInvitationMock.mockImplementationOnce(() =>
      Promise.reject(apiError(409)),
    );
    const { stdout, stderr, exitCode } = await runResend({ json: true });
    expect(exitCode).toBe(1);
    expect(stderr).not.toBe("");
    expect(stdout).toBe("");
  });
});
