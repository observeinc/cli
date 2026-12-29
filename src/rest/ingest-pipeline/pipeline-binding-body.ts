import type {
  PipelineBindingCreateRequest,
  PipelineBindingUpdateRequest,
} from "../generated";

// The generated client types predicate values as a Set, but sends the body
// through JSON.stringify, which writes a Set as {}. The API takes an array.
export type PipelineBindingCreateBody = Omit<
  PipelineBindingCreateRequest,
  "predicate"
> & { predicate: { field: string; values: string[] } };

export type PipelineBindingUpdateBody = Omit<
  PipelineBindingUpdateRequest,
  "predicate"
> & { predicate?: { field?: string; values?: string[] } };
