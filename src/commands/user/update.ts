import chalk from "chalk";
import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { updateUser } from "../../rest/user/update-user";
import {
  ResponseError,
  type UsersUpdateRequest,
  UsersUpdateStatus,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";

interface UpdateUserFlags {
  label?: string;
  status?: UsersUpdateStatus;
  expiresAt?: string;
  clearExpiresAt?: boolean;
  json?: boolean;
}

/** Flags that cannot form an update: none given, or --expires-at with --clear-expires-at. `code` is a stable identifier callers can branch on without parsing the message. */
export class UpdateUserFlagError extends Error {
  constructor(
    message: string,
    readonly code: "empty-update" | "conflicting-expires-at",
  ) {
    super(message);
    this.name = "UpdateUserFlagError";
  }
}

/**
 * Builds the JSON Merge Patch body from the flags, containing only the fields
 * the caller provided. Throws `UpdateUserFlagError` when no field is provided or
 * `--expires-at` and `--clear-expires-at` conflict. Value formats (label length,
 * RFC 3339 timestamps) are validated by the API.
 */
export function buildUpdateUserBody(
  flags: UpdateUserFlags,
): UsersUpdateRequest {
  const { label, status, expiresAt, clearExpiresAt } = flags;

  if (expiresAt !== undefined && clearExpiresAt === true) {
    throw new UpdateUserFlagError(
      "--expires-at and --clear-expires-at cannot be used together",
      "conflicting-expires-at",
    );
  }

  const body: UsersUpdateRequest = {};
  if (label !== undefined) body.label = label;
  if (status !== undefined) body.status = status;
  if (expiresAt !== undefined) body.expiresAt = expiresAt;
  // In a merge patch, null removes the expiration. Overwriting is safe: the
  // conflict check above rules out --expires-at here.
  if (clearExpiresAt === true) body.expiresAt = null;

  if (Object.keys(body).length === 0) {
    throw new UpdateUserFlagError(
      "Nothing to update: pass at least one of --label, --status, --expires-at or --clear-expires-at",
      "empty-update",
    );
  }
  return body;
}

export interface UpdateUserDeps {
  loadConfig?: typeof loadConfig;
  updateUser?: typeof updateUser;
}

export async function update(
  this: LocalContext,
  flags: UpdateUserFlags,
  id: string,
  deps: UpdateUserDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updateUser: updateUserImpl = updateUser,
  } = deps;
  const { process, writer: _writer } = this;
  // With --json, mute info/success/warn so stdout is only the JSON; errors still go to stderr.
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  let body: UsersUpdateRequest;
  try {
    body = buildUpdateUserBody(flags);
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();
    writer.info("Updating user...");
    const user = await updateUserImpl({ config, id, body });

    if (flags.json) {
      writer.write(JSON.stringify(user, null, 2));
      return;
    }
    // The API returns `email: null` for accounts that have none; fall back to the label.
    writer.write(
      chalk.green("Updated user ") +
        `${chalk.bold(user.email ?? user.label)} (id ${user.id})`,
    );
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      writer.error(`User not found: ${id}`);
    } else {
      writer.error(`Error: ${await formatApiError(error)}`);
    }
    process.exitCode = 1;
  }
}

export const updateCommand = defineCommand({
  experimental: true,
  loader: async () => update,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "userId",
          brief: "User ID",
          parse: String,
        },
      ],
    },
    flags: {
      // Label length limit (3-128 bytes) comes from the /v1/users schema.
      label: {
        kind: "parsed",
        parse: String,
        brief: "New display name (3-128 bytes)",
        optional: true,
      },
      status: {
        kind: "enum",
        values: Object.values(UsersUpdateStatus),
        brief:
          "Active re-enables a disabled user; Disabled blocks sign-in and cancels a pending invite",
        optional: true,
      },
      expiresAt: {
        kind: "parsed",
        parse: String,
        brief:
          "When the account expires, as an RFC 3339 timestamp after 1970-01-01T00:00:00Z (revokes the user's sessions and API tokens)",
        optional: true,
      },
      clearExpiresAt: {
        kind: "boolean",
        brief:
          "Remove the expiration so the account does not expire (revokes the user's sessions and API tokens)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the updated user as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Update a user",
    fullDescription: [
      "Update a user by ID via the /v1/users REST API.",
      "",
      "Only the fields you pass as flags are changed (JSON Merge Patch). Use",
      "--clear-expires-at to remove an expiration. Changing someone else's label",
      "or any expiration needs the admin:workspace permission. Service accounts",
      "cannot be changed this way. A user who signs in through your identity",
      "provider gets their label from it, and one it disabled must be re-enabled",
      "there.",
      "",
      "Setting or clearing an expiration revokes the user's existing sessions",
      "and API tokens, so they must sign in again and replace their tokens.",
      "",
      "Examples:",
      "  observe user update 42 --label 'Ada Lovelace'",
      "  observe user update 42 --status Disabled",
      "  observe user update 42 --expires-at 2027-01-01T00:00:00Z",
    ].join("\n"),
  },
});
