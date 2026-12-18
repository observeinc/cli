import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { User, UsersApi, UsersCreateRequest } from "../generated";

/** Creates (or invites) a user via `POST /v1/users`. */
export async function createUser({
  config,
  body,
  usersApi,
}: {
  config: Config;
  body: UsersCreateRequest;
  /** Inject a configured API (tests pass one with a stub `fetchApi`). */
  usersApi?: UsersApi;
}): Promise<User> {
  const api = usersApi ?? new ObserveRestSDK(config).usersApi;
  return api.createUser({ usersCreateRequest: body });
}
