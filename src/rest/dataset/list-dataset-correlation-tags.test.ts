import { describe, expect, mock, test } from "bun:test";
import type { DatasetBrief, DatasetResource } from "../generated";
import type { getDataset } from "./get-dataset";
import {
  listDatasetCorrelationTags,
  toDatasetCorrelationTagsRead,
} from "./list-dataset-correlation-tags";

function dataset(
  correlationTags: DatasetResource["correlationTags"],
  id = "42",
): DatasetResource {
  return {
    id,
    label: "Logs/checkout",
    correlationTags,
  } as unknown as DatasetResource;
}

describe("toDatasetCorrelationTagsRead", () => {
  test("projects an own mapping", () => {
    const read = toDatasetCorrelationTagsRead(
      dataset([
        {
          id: "AXsiown",
          tag: "service.name",
          path: { field: "attrs", path: "svc" },
          origin: { id: "42" },
          createdBy: { id: "7", label: "Ada Lovelace" },
          discoveryRuleAlias: null,
        },
      ]),
    );
    expect(read).toEqual({
      datasetId: "42",
      label: "Logs/checkout",
      correlationTags: [
        {
          id: "AXsiown",
          tag: "service.name",
          field: "attrs",
          path: "svc",
          inherited: false,
          createdBy: "Ada Lovelace",
        },
      ],
      idsMissing: false,
    });
  });

  test("keeps the origin of an inherited mapping, with its label when expanded", () => {
    const read = toDatasetCorrelationTagsRead(
      dataset([
        {
          id: "AXsia",
          tag: "a",
          path: { field: "f", path: "" },
          origin: { id: "41", record: { label: "Logs/raw" } as DatasetBrief },
        },
        {
          id: "AXsib",
          tag: "b",
          path: { field: "f", path: "" },
          origin: { id: "40" },
        },
      ]),
    );
    expect(read.correlationTags.map((r) => [r.inherited, r.origin])).toEqual([
      [true, { id: "41", label: "Logs/raw" }],
      [true, { id: "40" }],
    ]);
  });

  test("compares origins with the server's dataset id, not the requested one", async () => {
    const getFn = mock<typeof getDataset>(() =>
      Promise.resolve(
        dataset([
          {
            id: "AXsiown",
            tag: "a",
            path: { field: "f", path: "" },
            origin: { id: "42" },
          },
        ]),
      ),
    );
    const read = await listDatasetCorrelationTags({
      config: { customerId: "123", token: "tok", domain: "observeinc.com" },
      datasetId: "042",
      getDataset: getFn,
    });
    expect(getFn.mock.calls[0]![0].id).toBe("042");
    expect(read.datasetId).toBe("42");
    expect(read.correlationTags[0]?.inherited).toBe(false);
  });

  test("falls back to the user id when createdBy has no label", () => {
    const read = toDatasetCorrelationTagsRead(
      dataset([
        {
          id: "AXsia",
          tag: "a",
          path: { field: "f", path: "" },
          origin: { id: "42" },
          createdBy: { id: "7", label: "" },
        },
      ]),
    );
    expect(read.correlationTags[0]?.createdBy).toBe("7");
  });

  test("keeps the discovery rule alias", () => {
    const read = toDatasetCorrelationTagsRead(
      dataset([
        {
          id: "AXsia",
          tag: "a",
          path: { field: "f", path: "" },
          origin: { id: "42" },
          discoveryRuleAlias: "aws-region",
        },
      ]),
    );
    expect(read.correlationTags[0]?.discoveryRuleAlias).toBe("aws-region");
  });

  test("flags missing ids, and leaves inherited unknown, while the write API is off", () => {
    const read = toDatasetCorrelationTagsRead(
      dataset([{ tag: "a", path: { field: "f", path: "" } }]),
    );
    expect(read.idsMissing).toBe(true);
    expect(read.correlationTags).toEqual([{ tag: "a", field: "f", path: "" }]);
  });

  test("does not flag missing ids on a dataset without mappings", () => {
    expect(toDatasetCorrelationTagsRead(dataset([])).idsMissing).toBe(false);
  });
});
