import chalk from "chalk";
import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { resendUserInvitation } from "../../rest/user/resend-user-invitation";
import { ResponseError } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { formatUserSummary } from "./shared";

interface ResendUserInvitationFlags {
  json?: boolean;
}

export interface ResendUserInvitationDeps {
  loadConfig?: typeof loadConfig;
  resendUserInvitation?: typeof resendUserInvitation;
}

export async function resendInvitation(
  this: LocalContext,
  flags: ResendUserInvitationFlags,
  id: string,
  deps: ResendUserInvitationDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    resendUserInvitation: resendUserInvitationImpl = resendUserInvitation,
  } = deps;
  const { process, writer: _writer } = this;
  // With --json, mute info/success/warn so stdout is only the JSON; errors still go to stderr.
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const config = loadConfigImpl();
    writer.info("Resending invitation...");
    const user = await resendUserInvitationImpl({ config, id });

    if (flags.json) {
      writer.write(JSON.stringify(user, null, 2));
      return;
    }
    writer.write(
      chalk.green("Resent invitation to ") + formatUserSummary(user),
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

export const resendInvitationCommand = defineCommand({
  experimental: true,
  loader: async () => resendInvitation,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "userId",
          brief: "ID of the invited user",
          parse: String,
        },
      ],
    },
    flags: {
      json: {
        kind: "boolean",
        brief: "Output the invited user as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Resend a pending invitation",
    fullDescription: [
      "Email a new invitation to a user who has not accepted theirs yet, via",
      "the /v1/users REST API. Only a user whose invitation is still pending",
      "(status Created) can be re-invited; any other account is rejected.",
      "",
      "Each run sends another email and voids the previous invitation link, so",
      "only the newest link works. Needs the user:invite permission; scoped",
      "tokens are rejected.",
      "",
      "If the user's own expiration has passed, extend it with",
      "`observe user update <userId> --expires-at <time>` or remove it with",
      "`--clear-expires-at` (both need admin:workspace), then resend.",
      "",
      "Examples:",
      "  observe user resend-invitation 42",
      "  observe user resend-invitation 42 --json",
    ].join("\n"),
  },
});
