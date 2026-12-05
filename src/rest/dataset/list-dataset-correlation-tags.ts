import type { Config } from "../../lib/config";
import type { DatasetCorrelationTag, DatasetResource } from "../generated";
import { getDataset } from "./get-dataset";

export interface DatasetCorrelationTagRow {
  /** Missing while the correlation tag write API is off for the customer. */
  id?: string;
  tag: string;
  field: string;
  /** `""` means the whole field. */
  path: string;
  /** Missing while the correlation tag write API is off for the customer. */
  inherited?: boolean;
  /** Set only on an inherited mapping. */
  origin?: { id: string; label?: string };
  createdBy?: string;
  discoveryRuleAlias?: string;
}

export interface DatasetCorrelationTagsRead {
  /** The server's dataset id, which may be spelled differently from the one asked for. */
  datasetId: string;
  label: string;
  correlationTags: DatasetCorrelationTagRow[];
  /** The dataset has mappings, but none carries an id: the write API is off. */
  idsMissing: boolean;
}

export async function listDatasetCorrelationTags({
  config,
  datasetId,
  getDataset: getD = getDataset,
}: {
  config: Config;
  datasetId: string;
  getDataset?: typeof getDataset;
}) {
  // getDataset reads with expand=true, which the origin dataset's label needs.
  const dataset = await getD({ config, id: datasetId });
  return toDatasetCorrelationTagsRead(dataset);
}

export function toDatasetCorrelationTagsRead(
  dataset: DatasetResource,
): DatasetCorrelationTagsRead {
  const tags = dataset.correlationTags;
  return {
    datasetId: dataset.id,
    label: dataset.label,
    // Compare origins with the server's id, because the argument may spell the
    // same id differently, such as with a leading zero.
    correlationTags: tags.map((tag) => toRow(tag, dataset.id)),
    idsMissing: tags.length > 0 && tags.every((tag) => tag.id === undefined),
  };
}

function toRow(tag: DatasetCorrelationTag, datasetId: string) {
  const row: DatasetCorrelationTagRow = {
    tag: tag.tag,
    field: tag.path.field,
    path: tag.path.path,
  };
  if (tag.id !== undefined) row.id = tag.id;
  if (tag.origin !== undefined) {
    row.inherited = tag.origin.id !== datasetId;
    if (row.inherited) {
      row.origin = { id: tag.origin.id };
      if (tag.origin.record !== undefined) {
        row.origin.label = tag.origin.record.label;
      }
    }
  }
  if (tag.createdBy) {
    const { id, label } = tag.createdBy;
    row.createdBy = label === undefined || label === "" ? id : label;
  }
  if (tag.discoveryRuleAlias) {
    row.discoveryRuleAlias = tag.discoveryRuleAlias;
  }
  return row;
}
