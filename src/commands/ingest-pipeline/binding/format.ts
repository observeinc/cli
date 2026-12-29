import chalk from "chalk";
import type { Writer } from "../../../lib/writer";
import type {
  DatasetRef,
  PipelineBindingResource,
  PipelineSpecVersionRef,
} from "../../../rest/generated";

export function formatSpecVersion({
  id,
  record,
}: PipelineSpecVersionRef): string {
  return record ? `${record.specName}@${record.version}` : id;
}

export function formatDataset({ id, record }: DatasetRef): string {
  return record?.label ?? id;
}

export function printBindingChange({
  writer,
  action,
  binding: { id, label, status },
}: {
  writer: Writer;
  action: string;
  binding: PipelineBindingResource;
}): void {
  writer.write(
    chalk.green(`${action} pipeline binding `) +
      chalk.bold(id) +
      chalk.green(` — "${label}"`),
  );
  writer.write(`State: ${status.state}`);
  writer.write(
    `Check the state with:\n  observe ingest-pipeline binding view ${id}`,
  );
}
