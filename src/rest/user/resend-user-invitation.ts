import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { User } from "../generated";

/**
 * Resends an invited user's invitation via `POST /v1/users/{id}/resend-invitation`.
 * Not idempotent: each call emails a new link and voids the previous one, so do
 * not retry it.
 */
export async function resendUserInvitation({
  config,
  id,
}: {
  config: Config;
  id: string;
}): Promise<User> {
  const sdk = new ObserveRestSDK(config);
  return sdk.usersApi.resendUserInvitation({ id });
}
