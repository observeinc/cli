import type { MonitorHealth } from "../generated";

/*
 * Hand-written copies of the legacy `MonitorV2*` wire schemas.
 *
 * Accounts without the versioned monitor API (`Observe-Api-Version:
 * 2026-10-06`) get the unversioned `/v1/monitors` bodies, which the API
 * documents as stable. Newer specs describe only the versioned shape
 * (`MonitorCreateRequest` / `MonitorUpdateRequest` / `MonitorResource`, which
 * the commands use as generated), so a client generated from them has no
 * export for any of the names below. They stay for the legacy fallback.
 *
 * Remove them once the versioned API is on for every account.
 */

export enum MonitorV2RuleKind {
  Anomaly = "Anomaly",
  Count = "Count",
  Promote = "Promote",
  Threshold = "Threshold",
}

export enum MonitorV2ActionType {
  Email = "Email",
  PagerDuty = "PagerDuty",
  Slack = "Slack",
  Webhook = "Webhook",
}

/** Passed through verbatim from `--file`; the CLI never reads inside it. */
export type MonitorV2Definition = Record<string, unknown>;

/** Only the fields the CLI reads are typed; the rest round-trips untouched. */
export interface MonitorV2ActionRule {
  actionId?: string;
  definition?: {
    type: MonitorV2ActionType;
    inline?: boolean;
    name?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface MonitorV2Scheduling {
  transform?: { freshnessGoal?: string | number };
  scheduled?: {
    cronConfig?: string;
    timezone: string;
    alarmMode?: "PerRun" | "Ongoing";
  };
}

/** Body of the unversioned `PATCH /v1/monitors/{id}`. */
export interface MonitorV2PatchRequest {
  name?: string;
  description?: string;
  disabled?: boolean;
  ruleKind?: MonitorV2RuleKind;
  definition?: MonitorV2Definition;
  actionRules?: MonitorV2ActionRule[];
}

/**
 * The monitor body the *unversioned* `/v1/monitors` endpoints return, for
 * accounts without the versioned API. `POST /v1/monitors` and
 * `GET /v1/monitors/{id}` serve two shapes, picked by the `Observe-Api-Version`
 * header; codegen describes the versioned one, so the generated client carries
 * no type for this one.
 *
 * Everything below `id`/`name`/`ruleKind`/`definition` is optional because the
 * API omits fields rather than nulling them, and `preserveMonitorGetFields`
 * copies some of them back off the raw body.
 */
export interface Monitor {
  id: string;
  name: string;
  ruleKind: MonitorV2RuleKind;
  definition: MonitorV2Definition;
  description?: string | null;
  disabled?: boolean;
  health?: MonitorHealth;
  actionRules?: MonitorV2ActionRule[];
  effectiveScheduling?: MonitorV2Scheduling;
}
