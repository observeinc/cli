import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelinePredicateInput,
  PipelinePreviewRequest,
  PipelinePreviewResponse,
} from "../generated";
import { readExact } from "./exact-json";

export type PreviewPipelineBody = Omit<PipelinePreviewRequest, "predicate"> & {
  predicate?: { field: string; values: string[] };
};

export async function previewPipeline({
  config,
  body: { predicate, ...body },
  startTime,
  endTime,
}: {
  config: Config;
  body: PreviewPipelineBody;
  startTime?: string;
  endTime?: string;
}): Promise<PipelinePreviewResponse> {
  const sdk = new ObserveRestSDK(config);
  return readExact(
    await sdk.ingestPipelinesApi.previewPipelineSpecRaw({
      pipelinePreviewRequest: {
        ...body,
        // The generated type is a Set, which JSON.stringify writes as {}.
        predicate: predicate as unknown as PipelinePredicateInput | undefined,
      },
      startTime,
      endTime,
    }),
  );
}
