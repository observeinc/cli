import chalk from "chalk";
import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { createUser } from "../../rest/user/create-user";
import {
  type User,
  type UsersCreateRequest,
  UsersSignInMethod,
  UsersSsoMethod,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { formatUserSummary } from "./shared";

interface CreateUserFlags {
  email: string;
  label: string;
  signInMethod?: UsersSignInMethod;
  ssoMethod?: UsersSsoMethod;
  ssoIdentity?: string;
  json?: boolean;
}

/** Invalid --sso-* flag combination. `code` is a stable identifier callers can branch on without parsing the message. */
export class CreateUserFlagError extends Error {
  constructor(
    message: string,
    readonly code: "sso-fields-missing" | "sso-fields-unexpected",
  ) {
    super(message);
    this.name = "CreateUserFlagError";
  }
}

/**
 * Validates the sign-in and SSO flag combination and returns the strict
 * request body. Throws `CreateUserFlagError` with a user-facing message when
 * the flags are inconsistent.
 */
export function buildCreateUserBody(
  flags: CreateUserFlags,
): UsersCreateRequest {
  const { email, label, ssoMethod, ssoIdentity } = flags;
  const signInMethod = flags.signInMethod ?? UsersSignInMethod.Password;

  if (signInMethod === UsersSignInMethod.Sso) {
    if (ssoMethod === undefined || !ssoIdentity?.trim()) {
      throw new CreateUserFlagError(
        "--sign-in-method Sso requires --sso-method and --sso-identity",
        "sso-fields-missing",
      );
    }
    return { email, label, signInMethod, ssoMethod, ssoIdentity };
  }

  // The endpoint answers 400 to unexpected fields; any supplied value (even "") counts as an SSO flag.
  if (ssoMethod !== undefined || ssoIdentity !== undefined) {
    throw new CreateUserFlagError(
      "--sso-method and --sso-identity require --sign-in-method Sso",
      "sso-fields-unexpected",
    );
  }
  // The API rejects fields it does not expect for a Password invite, so send only these.
  return { email, label, signInMethod };
}

export function classifyCreateOutcome({
  signInMethod,
}: {
  signInMethod: UsersSignInMethod;
}): "invited" | "created" {
  // A Password user is emailed an invite; an SSO user is created active right away.
  return signInMethod === UsersSignInMethod.Password ? "invited" : "created";
}

function formatCreateResult({
  user,
  signInMethod,
}: {
  user: User;
  signInMethod: UsersSignInMethod;
}) {
  const userSummary = formatUserSummary(user);
  switch (classifyCreateOutcome({ signInMethod })) {
    case "invited":
      return chalk.green("Invited ") + userSummary;
    case "created":
      return chalk.green("Created user ") + userSummary;
  }
}

export interface CreateUserDeps {
  loadConfig?: typeof loadConfig;
  createUser?: typeof createUser;
}

export async function create(
  this: LocalContext,
  flags: CreateUserFlags,
  deps: CreateUserDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createUser: createUserImpl = createUser,
  } = deps;
  const { process, writer: _writer } = this;
  // With --json, mute info/success/warn so stdout is only the JSON; errors still go to stderr.
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const body = buildCreateUserBody(flags);
    const config = loadConfigImpl();
    writer.info("Creating user...");
    const user = await createUserImpl({ config, body });

    if (flags.json) {
      writer.write(JSON.stringify(user, null, 2));
      return;
    }
    writer.write(
      formatCreateResult({
        user,
        signInMethod: body.signInMethod,
      }),
    );
  } catch (error) {
    const message = await formatApiError(error);
    writer.error(`Error: ${message}`);
    const pendingId = RESEND_INVITATION_PATH.exec(message)?.[1];
    if (pendingId) {
      writer.error(
        `Resend the pending invitation with \`observe user resend-invitation ${pendingId}\`.`,
      );
    }
    process.exitCode = 1;
  }
}

// The API names this path, with the user's id, when the fix is to resend: a 409
// for an email that already has a pending invitation, or a 500 when the invite
// email could not be queued. Other existing-user conflicts share the 409 type
// `user_already_exists`, so the path is what tells them apart.
const RESEND_INVITATION_PATH = /\/v1\/users\/(\d+)\/resend-invitation/;

export const createCommand = defineCommand({
  experimental: true,
  loader: async () => create,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [],
    },
    flags: {
      email: {
        kind: "parsed",
        parse: String,
        brief: "Email address of the user",
      },
      // Label length limit (3-128 bytes) comes from the /v1/users schema.
      label: {
        kind: "parsed",
        parse: String,
        brief: "Display name (3-128 bytes)",
      },
      signInMethod: {
        kind: "enum",
        values: Object.values(UsersSignInMethod),
        brief: "How the user signs in (default Password)",
        optional: true,
      },
      ssoMethod: {
        kind: "enum",
        values: Object.values(UsersSsoMethod),
        brief: "SSO method (required with --sign-in-method Sso)",
        optional: true,
      },
      ssoIdentity: {
        kind: "parsed",
        parse: String,
        brief:
          "User id at the identity provider (required with --sign-in-method Sso)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the user as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Invite or create a user",
    fullDescription: [
      "Add a person to your organization via the /v1/users REST API.",
      "",
      "By default (--sign-in-method Password) Observe emails an invite link.",
      "With --sign-in-method Sso the user is created active, no email is sent,",
      "and --sso-method and --sso-identity are required. Creating an SSO user",
      "needs the admin:workspace permission.",
      "",
      "Examples:",
      "  observe user create --email ada@example.com --label 'Ada Lovelace'",
      "  observe user create --email ada@example.com --label 'Ada Lovelace' \\",
      "    --sign-in-method Sso --sso-method Saml --sso-identity ada@idp",
    ].join("\n"),
  },
});
