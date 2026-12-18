import { describe, expect, test } from "bun:test";
import { UsersSignInMethod, UsersStatus } from "../generated";
import { createUser } from "./create-user";
import { configStub, userStub, usersApiResponding } from "./test-fixtures";

const config = configStub;

const userJson = userStub({ status: UsersStatus.Created });

const body = {
  email: "ada@example.com",
  label: "Ada Lovelace",
  signInMethod: UsersSignInMethod.Password,
};

describe("createUser", () => {
  test("posts the body to /v1/users and returns the created user", async () => {
    const { usersApi, requests } = usersApiResponding(201, userJson);
    const user = await createUser({ config, body, usersApi });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("POST");
    expect(new URL(requests[0]!.url).pathname).toBe("/v1/users");
    expect(requests[0]!.body).toEqual(body);
    expect(user).toEqual(userJson);
  });
});
