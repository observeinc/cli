import { describe, expect, test } from "bun:test";
import { readStagesFile } from "./stages-file";

const read = (text: string) =>
  readStagesFile({ path: "stages.json", readFile: () => text });

describe("readStagesFile", () => {
  test.each([
    ["an array", '[{"kind":"New","const":1.0}]'],
    [
      "an object with stages",
      '{"version":"1.0.0","stages":[{"kind":"New","const":1.0}]}',
    ],
  ])("passes the stages of %s through untouched", (_, text) => {
    expect(JSON.stringify(read(text))).toBe('[{"kind":"New","const":1.0}]');
  });

  test.each(["{}", '{"stages":{}}', "null", '"stages"', "3"])(
    "rejects %s",
    (text) => {
      expect(() => read(text)).toThrow(
        '--file must contain a JSON array of stages, or an object with a "stages" array.',
      );
    },
  );

  test("names the flag when the file is not JSON", () => {
    expect(() => read("[{")).toThrow("Failed to parse --file");
  });

  test("names a file that does not exist", () => {
    expect(() => readStagesFile({ path: "/no/such/stages.json" })).toThrow(
      "/no/such/stages.json",
    );
  });
});
