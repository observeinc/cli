import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isPlainObject } from "../../lib/parsers";
import type { PipelineStage } from "../../rest/generated";
import { parseExactJson } from "../../rest/ingest-pipeline/exact-json";

export function readStagesFile({
  path,
  readFile = (file) => readFileSync(file, "utf-8"),
}: {
  path: string;
  readFile?: (path: string) => string;
}): PipelineStage[] {
  const text = readFile(resolve(path));
  let content: unknown;
  try {
    content = parseExactJson(text);
  } catch (cause) {
    throw new Error(
      `Failed to parse --file: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
  const stages = isPlainObject(content) ? content.stages : content;
  if (!Array.isArray(stages)) {
    throw new Error(
      '--file must contain a JSON array of stages, or an object with a "stages" array.',
    );
  }
  // The server checks the stages themselves and reports every problem.
  return stages as PipelineStage[];
}
