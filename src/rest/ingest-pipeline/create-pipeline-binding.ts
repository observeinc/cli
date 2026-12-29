import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineBindingResource,
  PipelinePredicateInput,
} from "../generated";
import type { PipelineBindingCreateBody } from "./pipeline-binding-body";
import { asGeneratedPredicate } from "./predicate";

export async function createPipelineBinding({
  config,
  body,
  expand,
}: {
  config: Config;
  body: PipelineBindingCreateBody;
  expand?: boolean;
}): Promise<PipelineBindingResource> {
  const sdk = new ObserveRestSDK(config);
  return sdk.ingestPipelinesApi.createPipelineBinding({
    pipelineBindingCreateRequest: {
      ...body,
      predicate: asGeneratedPredicate<PipelinePredicateInput>(body.predicate),
    },
    expand,
  });
}
