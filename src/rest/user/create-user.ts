import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { User, UsersCreateRequest } from "../generated";

/** Creates (or invites) a user via `POST /v1/users`. */
export async function createUser({
  config,
  body,
}: {
  config: Config;
  body: UsersCreateRequest;
}): Promise<User> {
  const sdk = new ObserveRestSDK(config);
  return sdk.usersApi.createUser({ usersCreateRequest: body });
}
