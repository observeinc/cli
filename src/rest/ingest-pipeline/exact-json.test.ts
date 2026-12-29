import { describe, expect, test } from "bun:test";
import { parseExactJson } from "./exact-json";

describe("parseExactJson", () => {
  test.each([
    '{"const":9007199254740993}',
    '{"const":1.0}',
    "[1e20,-0,1.50,0.1,3]",
    '{"text":"1.0","none":null,"yes":true}',
  ])("%s is written back unchanged", (text) => {
    expect(JSON.stringify(parseExactJson(text))).toBe(text);
  });

  test("keeps ordinary numbers as numbers", () => {
    expect(parseExactJson('{"totalCount":2}')).toEqual({ totalCount: 2 });
  });
});
