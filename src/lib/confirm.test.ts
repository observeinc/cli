import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { makeDeleteConfirm } from "./confirm";

/** A process whose stdin is a real stream fed with `input`, then ended. */
function promptWith(input: string) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const confirm = makeDeleteConfirm({
    process: { stdin, stdout } as unknown as NodeJS.Process,
    resourceKind: "dataset",
  });
  const answer = confirm("Logs/errors (41000002)");
  stdin.end(input);
  return answer;
}

describe("makeDeleteConfirm", () => {
  test("y confirms, even when stdin closes right after", async () => {
    expect(await promptWith("y\n")).toBe(true);
    expect(await promptWith("Y\n")).toBe(true);
  });

  test.each(["n\n", "\n", "yes\n", "sure\n"])("%p declines", async (input) => {
    expect(await promptWith(input)).toBe(false);
  });

  test("end of input without an answer declines", async () => {
    expect(await promptWith("")).toBe(false);
  });
});
