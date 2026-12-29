import { describe, expect, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import {
  formatPipelineError,
  formatUser,
  formatVersion,
  parsePipelineId,
  failWithPipelineError,
} from "./shared";
import { apiError, responseError } from "./test-fixtures";

suppressAnsiColor();

describe("parsePipelineId", () => {
  test.each(["1", "41100005", "9223372036854775807"])(
    "returns %s unchanged",
    (value) => {
      expect(parsePipelineId(value)).toBe(value);
    },
  );

  test.each([
    "",
    " ",
    "0",
    "-1",
    "1.5",
    "1e3",
    "0x10",
    " 41100005",
    "41100005\n",
    "../bindings",
    "41100005/versions",
    "app/service-logs",
  ])("rejects %j and names it", (value) => {
    expect(() => parsePipelineId(value)).toThrow(`"${value}"`);
  });
});

describe("formatPipelineError", () => {
  test("adds one indented line per problem, without the null parts", async () => {
    const error = apiError(400, "invalid_stages", "4 problems in stages", [
      {
        stage: 0,
        field: "level",
        pointer: "/stages/0/map/fields/1",
        message: "unknown operation",
      },
      { stage: 2, field: null, pointer: null, message: "stage is empty" },
      {
        stage: null,
        field: null,
        pointer: "/stages",
        message: "too many stages",
      },
      { stage: null, field: null, pointer: null, message: "no output" },
    ]);
    expect(await formatPipelineError(error)).toBe(
      [
        "HTTP 400: 4 problems in stages",
        "  stage 0, field level, /stages/0/map/fields/1: unknown operation",
        "  stage 2: stage is empty",
        "  /stages: too many stages",
        "  no output",
      ].join("\n"),
    );
  });

  test.each([
    ["absent", undefined],
    ["null", null],
    ["empty", []],
    ["a string", "oops"],
    ["an object", { stage: 0 }],
  ])(
    "prints only the server message when details is %s",
    async (_, details) => {
      const error = apiError(400, "invalid_stages", "bad stages", details);
      expect(await formatPipelineError(error)).toBe("HTTP 400: bad stages");
    },
  );

  test("shows entries of an unexpected shape as JSON", async () => {
    const error = apiError(400, "invalid_stages", "bad stages", [
      null,
      "oops",
      { stage: 1 },
      { stage: "1", field: 7, message: "kept" },
    ]);
    expect(await formatPipelineError(error)).toBe(
      [
        "HTTP 400: bad stages",
        "  null",
        '  "oops"',
        '  {"stage":1}',
        "  kept",
      ].join("\n"),
    );
  });

  test.each([
    ["HTML", "<h1>Bad gateway</h1>", "HTTP 502: <h1>Bad gateway</h1>"],
    ["empty", "", "HTTP 502"],
    ["JSON null", "null", "HTTP 502: null"],
  ])("handles a body that is %s", async (_, body, expected) => {
    expect(await formatPipelineError(responseError(502, body))).toBe(expected);
  });

  test("handles an error that is not an API response", async () => {
    expect(await formatPipelineError(new Error("no network"))).toBe(
      "no network",
    );
  });
});

describe("failWithPipelineError", () => {
  test("a 404 keeps the server message when no resource is named", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await failWithPipelineError({
      context,
      error: apiError(404, "not_found", "no such thing"),
    });
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("no such thing");
  });
});

test.each([
  ["the label", { id: "42", label: "Ada Lovelace" }, "Ada Lovelace"],
  ["the ID without a label", { id: "42" }, "42"],
])("formatUser gives %s", (_, user, expected) => {
  expect(formatUser(user)).toBe(expected);
});

test.each([
  [
    "the version number",
    { id: "7", record: { version: "1.2.0", specName: "a" } },
    "1.2.0",
  ],
  ["the ID without a record", { id: "7" }, "7"],
  ["a dash without a version", null, "-"],
])("formatVersion gives %s", (_, version, expected) => {
  expect(formatVersion(version)).toBe(expected);
});
