import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type { User, UsersApi, UsersUpdateRequest } from "../generated";

/** Updates a user via `PATCH /v1/users/{id}` (JSON Merge Patch). */
export async function updateUser({
  config,
  id,
  body,
  usersApi,
}: {
  config: Config;
  id: string;
  body: UsersUpdateRequest;
  /** Inject a configured API (tests pass one with a stub `fetchApi`). */
  usersApi?: UsersApi;
}): Promise<User> {
  const api = usersApi ?? new ObserveRestSDK(config).usersApi;
  return api.updateUser({ id, usersUpdateRequest: body });
}
