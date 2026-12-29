import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { createPipelineVersion } from "../../../rest/ingest-pipeline/create-pipeline-version";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { create } from "./create";
import { versionStub } from "./test-fixtures";

suppressAnsiColor();

const createFn = mock<typeof createPipelineVersion>();

async function runCreate({
  flags = {},
  file = JSON.stringify(versionStub().stages),
}: {
  flags?: Partial<Parameters<typeof create>[0]>;
  file?: string;
} = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await create.call(
    context,
    { version: "1.2.0", file: "stages.json", ...flags },
    "41100005",
    {
      loadConfig: loadConfigStub,
      createPipelineVersion: createFn,
      readFile: () => file,
    },
  );
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline version create", () => {
  beforeEach(() => {
    createFn.mockReset();
    createFn.mockResolvedValue(versionStub());
  });

  test("publishes the stages and shows the new ID", async () => {
    const { stdout, exitCode } = await runCreate({
      flags: { description: "add severity" },
    });
    expect(createFn.mock.calls[0]![0]).toMatchObject({
      specId: "41100005",
      body: {
        version: "1.2.0",
        description: "add severity",
        stages: versionStub().stages,
      },
      expand: true,
    });
    expect(stdout).toContain(
      'Published pipeline version 41200007 — "app/service-logs@1.2.0"',
    );
    expect(exitCode).toBeUndefined();
  });

  test("takes only the stages from `version view` output", async () => {
    await runCreate({
      flags: { version: "1.3.0" },
      file: JSON.stringify(versionStub()),
    });
    expect(createFn.mock.calls[0]![0].body).toEqual({
      version: "1.3.0",
      description: undefined,
      stages: versionStub().stages,
    });
  });

  test("--format json prints the version", async () => {
    const { stdout } = await runCreate({ flags: { format: "json" } });
    expect(JSON.parse(stdout)).toEqual(versionStub());
  });

  test("--format csv prints one property per line", async () => {
    const { stdout } = await runCreate({ flags: { format: "csv" } });
    expect(stdout).toStartWith("property,value\nid,41200007\n");
  });

  test("a file without stages is refused before any request", async () => {
    const { stderr, exitCode } = await runCreate({ file: '{"map":{}}' });
    expect(createFn).not.toHaveBeenCalled();
    expect(stderr).toContain("must contain a JSON array of stages");
    expect(exitCode).toBe(1);
  });

  test("invalid stages print one line per problem", async () => {
    createFn.mockRejectedValue(
      apiError(400, "invalid_stages", "2 problems in stages", [
        { stage: 0, field: "a", pointer: "/0/map", message: "bad path" },
        { stage: null, field: null, pointer: null, message: "no validFrom" },
      ]),
    );
    const { stderr, exitCode } = await runCreate();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(
      [
        "Error: HTTP 400: 2 problems in stages",
        "  stage 0, field a, /0/map: bad path",
        "  no validFrom",
      ].join("\n"),
    );
  });

  test.each([
    [404, "not_found", "nope", "Pipeline spec not found: 41100005"],
    [409, "conflict", "version exists", "Error: HTTP 409: version exists"],
  ])("reports a %d", async (status, type, message, expected) => {
    createFn.mockRejectedValue(apiError(status, type, message));
    const { stderr, exitCode } = await runCreate();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(expected);
  });
});
