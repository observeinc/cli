import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelinePredicateInput,
  PipelinePreviewRequest,
  PipelinePreviewResponse,
} from "../generated";
import { readExact } from "./exact-json";
import { asGeneratedPredicate, type WirePredicate } from "./predicate";

export type PreviewPipelineBody = Omit<PipelinePreviewRequest, "predicate"> & {
  predicate?: WirePredicate<PipelinePredicateInput>;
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
        predicate:
          predicate && asGeneratedPredicate<PipelinePredicateInput>(predicate),
      },
      startTime,
      endTime,
    }),
  );
}
