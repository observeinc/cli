import { describe, expect, test } from "bun:test";
import {
  UsersStatus,
  UsersUpdateStatus,
  type UsersUpdateRequest,
} from "../generated";
import { configStub, userStub, usersApiResponding } from "./test-fixtures";
import { updateUser } from "./update-user";

const config = configStub;

const userJson = userStub({ status: UsersStatus.Disabled });

describe("updateUser", () => {
  test("patches /v1/users/{id} with only the provided fields and returns the user", async () => {
    const { usersApi, requests } = usersApiResponding(200, userJson);
    const body: UsersUpdateRequest = { status: UsersUpdateStatus.Disabled };
    const user = await updateUser({ config, id: "42", body, usersApi });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("PATCH");
    expect(new URL(requests[0]!.url).pathname).toBe("/v1/users/42");
    expect(requests[0]!.body).toStrictEqual({ status: "Disabled" });
    expect(user).toEqual(userJson);
  });

  test("preserves expiresAt: null in the JSON body when clearing expiration", async () => {
    const { usersApi, requests } = usersApiResponding(200, userJson);
    await updateUser({ config, id: "42", body: { expiresAt: null }, usersApi });
    expect(requests[0]!.body).toStrictEqual({ expiresAt: null });
  });

  test("url-encodes the user id in the path", async () => {
    const { usersApi, requests } = usersApiResponding(200, userJson);
    await updateUser({
      config,
      id: "a/b",
      body: { label: "Ada Lovelace" },
      usersApi,
    });
    expect(new URL(requests[0]!.url).pathname).toBe("/v1/users/a%2Fb");
  });
});
