import type { PipelineSpecVersionResource } from "../../../rest/generated";

export function formatVersionName({
  spec,
  version,
}: PipelineSpecVersionResource): string {
  return `${spec.record?.name ?? spec.id}@${version}`;
}
