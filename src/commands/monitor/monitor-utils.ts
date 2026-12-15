import chalk from "chalk";
import { MonitorRuleKind } from "../../rest/generated";
import type { MonitorV2RuleKind } from "../../rest/monitor/types";

export function ruleKindColor(
  kind: MonitorRuleKind | MonitorV2RuleKind | undefined,
): string {
  if (!kind) return chalk.dim("-");
  switch (kind) {
    case MonitorRuleKind.Threshold:
      return chalk.cyan(kind);
    case MonitorRuleKind.Count:
      return chalk.green(kind);
    case MonitorRuleKind.Promote:
      return chalk.magenta(kind);
    case MonitorRuleKind.Anomaly:
      return chalk.yellow(kind);
    case MonitorRuleKind.Composite:
      return chalk.blue(kind);
    default:
      return chalk.dim(kind);
  }
}

/** What the server prints in place of a stored secret, such as a webhook header. */
export const REDACTED_PLACEHOLDER = "***REDACTED***";

/** Dotted paths of every string in `value` that is the redaction mask. */
export function findRedactedPaths(value: unknown, path = ""): string[] {
  if (value === REDACTED_PLACEHOLDER) return [path || "(root)"];
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => findRedactedPaths(v, `${path}[${i}]`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) =>
      findRedactedPaths(v, path ? `${path}.${k}` : k),
    );
  }
  return [];
}
