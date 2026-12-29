import type { Config } from "../../lib/config";
import { ObserveRestSDK } from "../client";
import type {
  PipelineBindingResource,
  PipelinePredicatePatch,
} from "../generated";
import type { PipelineBindingUpdateBody } from "./pipeline-binding-body";
import { asGeneratedPredicate } from "./predicate";

export async function updatePipelineBinding({
  config,
  id,
  body,
  expand,
}: {
  config: Config;
  id: string;
  body: PipelineBindingUpdateBody;
  expand?: boolean;
}): Promise<PipelineBindingResource> {
  const sdk = new ObserveRestSDK(config);
  const { predicate, ...rest } = body;
  return sdk.ingestPipelinesApi.updatePipelineBinding({
    bindingId: id,
    pipelineBindingUpdateRequest: {
      ...rest,
      predicate:
        predicate && asGeneratedPredicate<PipelinePredicatePatch>(predicate),
    },
    expand,
  });
}
