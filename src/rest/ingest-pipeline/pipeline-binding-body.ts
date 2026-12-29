import type {
  PipelineBindingCreateRequest,
  PipelineBindingUpdateRequest,
  PipelinePredicateInput,
  PipelinePredicatePatch,
} from "../generated";
import type { WirePredicate } from "./predicate";

export type PipelineBindingCreateBody = Omit<
  PipelineBindingCreateRequest,
  "predicate"
> & { predicate: WirePredicate<PipelinePredicateInput> };

export type PipelineBindingUpdateBody = Omit<
  PipelineBindingUpdateRequest,
  "predicate"
> & { predicate?: WirePredicate<PipelinePredicatePatch> };
