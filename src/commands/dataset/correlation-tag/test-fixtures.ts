import { mock } from "bun:test";
import { ResponseError } from "../../../rest/generated/runtime";
import type {
  DatasetBrief,
  DatasetCorrelationTag,
  DatasetResource,
} from "../../../rest/generated";
import { toDatasetCorrelationTagsRead } from "../../../rest/dataset/list-dataset-correlation-tags";

export const loadConfigStub = mock(() => ({
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
}));

export const DATASET_ID = "42";

export const ownTag: DatasetCorrelationTag = {
  id: "AXsiown",
  tag: "service.name",
  path: { field: "attrs", path: "svc" },
  origin: { id: DATASET_ID },
  createdBy: { id: "7", label: "Ada Lovelace" },
  discoveryRuleAlias: null,
};

export const wholeFieldTag: DatasetCorrelationTag = {
  id: "AXsiwhole",
  tag: "host.name",
  path: { field: "host", path: "" },
  origin: { id: DATASET_ID },
  createdBy: { id: "8" },
  discoveryRuleAlias: null,
};

export const inheritedTag: DatasetCorrelationTag = {
  id: "AXsiinherited",
  tag: "k8s.namespace",
  path: { field: "namespace", path: "" },
  origin: { id: "41", record: { label: "Logs/raw" } as DatasetBrief },
  createdBy: null,
  discoveryRuleAlias: null,
};

export const inheritedNoLabelTag: DatasetCorrelationTag = {
  id: "AXsihidden",
  tag: "k8s.pod",
  path: { field: "pod", path: "" },
  origin: { id: "40" },
  createdBy: null,
  discoveryRuleAlias: null,
};

export const ruleTag: DatasetCorrelationTag = {
  id: "AXsirule",
  tag: "cloud.region",
  path: { field: "region", path: "" },
  origin: { id: DATASET_ID },
  createdBy: null,
  discoveryRuleAlias: "aws-region",
};

/** How the server returns a mapping while the correlation tag write API is off. */
export const flagOffTag: DatasetCorrelationTag = {
  tag: "service.name",
  path: { field: "attrs", path: "svc" },
};

export const ALL_TAGS = [
  ownTag,
  wholeFieldTag,
  inheritedTag,
  inheritedNoLabelTag,
  ruleTag,
];

export function datasetStub(
  correlationTags: DatasetCorrelationTag[] = ALL_TAGS,
  id = DATASET_ID,
): DatasetResource {
  return {
    id,
    label: "Logs/checkout",
    correlationTags,
  } as unknown as DatasetResource;
}

export function readStub(correlationTags: DatasetCorrelationTag[] = ALL_TAGS) {
  return toDatasetCorrelationTagsRead(datasetStub(correlationTags));
}

export function apiError(status: number, type: string, message: string) {
  return new ResponseError(
    new Response(JSON.stringify({ type, message }), {
      status,
      statusText: "",
      headers: { "content-type": "application/json" },
    }),
  );
}
