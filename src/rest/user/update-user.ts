import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { User, UsersUpdateRequest } from "../generated";

/** Updates a user via `PATCH /v1/users/{id}` (JSON Merge Patch). */
export async function updateUser({
  config,
  id,
  body,
}: {
  config: Config;
  id: string;
  body: UsersUpdateRequest;
}): Promise<User> {
  const sdk = new ObserveRestSDK(config);
  return sdk.usersApi.updateUser({ id, usersUpdateRequest: body });
}
