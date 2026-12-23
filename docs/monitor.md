# Monitor commands

Reference for `observe monitor` and its subcommands. For the one-line summary of
each command, see the README. Run `observe monitor <command> --help` for the
same flags in your installed version.

Commands marked **experimental** are hidden until `OBSERVE_CLI_EXPERIMENTAL=1`
is set, and their names, flags and output may change without notice.

Every command reads the profile set up by `observe auth login`. A failure in a
command prints a line starting with `✗` to stderr and exits with code 1; most
messages, including API, profile and `--file` read or parse errors, continue
with `Error:`. An invalid flag value is reported by the argument parser instead,
with its own message and a non-zero exit code. Check for a non-zero exit code
rather than matching the text.

- [Common errors](#common-errors)
- [Monitors](#monitors): list, view, create, update, delete, enable, disable
- [unmute](#monitor-unmute) and [preview](#monitor-preview) (experimental)
- [Shared actions](#shared-actions) (experimental)

## Common errors

| Message                                                                                       | Cause                                                                                                                                           |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `This feature isn't enabled for your account yet. Contact Observe support to request access.` | The API behind the command answered 403 because its feature is off for your account. Other 403s (missing permission) keep the server's message. |
| `HTTP 422 <status text>: <message>`                                                           | The server refused the definition as invalid. The message names the rule that failed. Fix the file and run the command again.                   |
| `HTTP 404 ...`                                                                                | The ID does not exist or you cannot see it.                                                                                                     |
| `HTTP 409 ...`                                                                                | The name is already in use, or (for `monitor action delete`) the action is still in use.                                                        |
| `Invalid monitor ID: "<id>". Must be a positive integer.`                                     | A monitor ID that is not a number.                                                                                                              |

Where a command takes `--json`, the flag prints the result as JSON and
suppresses the progress lines, so the output can be piped. `--format json|csv`
does the same where it is offered.

## Monitors

### Versioned and legacy shapes

`monitor view --json` prints a monitor, and `create` and `update` read the same
file. Accounts with the versioned monitor API (`Observe-Api-Version
2026-10-06`) use the native shape: `name`, `ruleKind`, `lookbackSeconds`,
`inputQuery`, `rules`, `scheduling`, `sharedActions`, `inlineActions` and so on.
All accounts take the legacy shape, which wraps the query in `definition` and
the notification rules in `actionRules`. A file with a `definition` or
`actionRules` key is treated as legacy.

On an account without the versioned API, `view`, `enable`, `disable` and
`delete` fall back to the legacy API on their own, and so does `update` for a
legacy-shape file or a patch of only `name`, `description`, `disabled` and
`ruleKind`. A legacy-shape `create` file works on every account. A
versioned-shape `create` file, and an `update` patch with any other versioned
field, fail with `The versioned monitor API is not enabled for this account, and
the file uses its shape. Use the legacy shape (ruleKind, definition,
actionRules) or ask Observe to enable it.`

Secret values such as webhook headers print as `***REDACTED***`. Send a mask
back unchanged on `update` to keep the stored value. `create` refuses a file
that holds a mask, because it has no stored value to keep.

### monitor list

List and search monitors.

```bash
observe monitor list --match latency --kind Threshold --no-disabled
```

| Flag                           | Description                                                           |
| ------------------------------ | --------------------------------------------------------------------- |
| `-m, --match <text>`           | Monitors whose name contains the text                                 |
| `--kind <kind>`                | Rule kind(s): `Anomaly`, `Composite`, `Count`, `Promote`, `Threshold` |
| `--disabled` / `--no-disabled` | Only disabled, or only enabled, monitors                              |
| `-s, --sort <field>`           | `id`, `name`, `kind` or `disabled`                                    |
| `--fields <list>`              | Comma-separated: `id`, `name`, `description`, `ruleKind`, `disabled`  |
| `--limit <n>`                  | 1-1000, default 100                                                   |
| `--offset <n>`                 | Skip this many results                                                |
| `--format json\|csv`, `--json` | Output format                                                         |

### monitor view

```bash
observe monitor view 42001 --json > monitor.json
```

Takes a monitor ID. Flags: `--format json|csv`, `--json`. Without a format flag
it prints a summary (ID, name, kind, health, the IDs of bound shared actions and
the names of inline actions) followed by the query and rules as JSON. On an
account without the versioned API it prints the action rules (action ID, inline,
type) and the `definition` instead. The `--json` body is the file you can edit and
pass to `monitor update --file`.

### monitor create

Create a monitor from a JSON file.

```bash
observe monitor create --file monitor.json
```

| Flag            | Description                           |
| --------------- | ------------------------------------- |
| `--file <path>` | JSON file with the monitor (required) |
| `--json`        | Print the created monitor as JSON     |

Example input, versioned shape:

```json
{
  "name": "Checkout error count",
  "ruleKind": "Count",
  "lookbackSeconds": 300,
  "inputQuery": {
    "outputStage": "main",
    "stages": [
      {
        "id": "main",
        "input": [
          {
            "inputName": "events",
            "datasetPath": "Default.kubernetes/Container Logs"
          }
        ],
        "pipeline": "filter contains(body, \"checkout failed\")"
      }
    ]
  },
  "rules": [
    {
      "level": "Error",
      "triggerComparisons": [
        { "compareFn": "Greater", "compareValue": "10", "valueType": "Int64" }
      ]
    }
  ]
}
```

Example input, legacy shape:

```json
{
  "name": "Checkout errors (legacy)",
  "ruleKind": "Count",
  "definition": {
    "inputQuery": {
      "outputStage": "main",
      "stages": [{ "stageID": "main", "pipeline": "filter true" }]
    },
    "rules": []
  }
}
```

Example output:

```text
Monitor 42001 created.
```

Errors: a legacy file without `definition` prints `--file must contain a
"definition" field.`; a file with masked values names the paths to replace;
a versioned file on an account without the versioned API fails as described
above; an invalid definition is a 422.

### monitor update

```bash
observe monitor view 42001 --json > monitor.json
# edit monitor.json
observe monitor update 42001 --file monitor.json
```

| Flag            | Description                                                            |
| --------------- | ---------------------------------------------------------------------- |
| `--file <path>` | JSON merge patch, or a full file from `monitor view --json` (required) |
| `--json`        | Print the updated monitor as JSON                                      |

On the versioned API the file is a JSON merge patch: omitted fields keep their
value, objects merge, arrays replace, and read-only fields are ignored. A legacy
file patches `name`, `description`, `ruleKind`, `definition`, `actionRules` and
`disabled`. A legacy file that holds masked values is refused, since the legacy
API would store the mask as the value; use the versioned shape.

Example: a patch that renames a monitor and changes its lookback.

```json
{ "name": "Checkout error count (prod)", "lookbackSeconds": 600 }
```

Output: `Monitor 42001 updated.`

### monitor delete

```bash
observe monitor delete 42001 --yes
```

Flag: `--yes` skips the confirmation prompt and is required when stdin is not a
terminal. Prints `Monitor 42001 deleted.` Without `--yes`, an unknown ID prints
`Monitor not found: <id>`; with `--yes` it fails with the HTTP 404 error.

### monitor enable / monitor disable

```bash
observe monitor disable 42001
observe monitor enable 42001 --json
```

Flag: `--json` prints the updated monitor. Without it, prints `Monitor 42001
enabled.` or `Monitor 42001 disabled.`

## monitor unmute

**Experimental.** Detach a monitor from every mute rule that targets it, so its
alerts notify again.

```bash
observe monitor unmute 42001
```

| Flag     | Description                                |
| -------- | ------------------------------------------ |
| `--json` | Print `{ "success": true, "id": "42001" }` |

A rule that targeted only this monitor is deleted. A rule that also targets
other monitors keeps muting them. Global rules stay in place because they match
by filter; find them with `observe monitor mute list --kind Global`. Running it
on a monitor with no mute rules succeeds. Needs the unmute API on your account,
otherwise the not-enabled error.

Output: `Monitor 42001 unmuted.`

## monitor preview

**Experimental.** Evaluate a monitor definition over a window and report the
alerts it would have raised. Nothing is saved, so you can preview a monitor
before it exists.

```bash
observe monitor preview --file monitor.json --start 2026-12-01T00:00:00Z --end 2026-12-02T00:00:00Z
```

| Flag                           | Description                                                                                                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--file <path>`                | JSON file in the versioned create shape, as for `monitor create` (required). Name, description, actions and AI settings are ignored; a missing name is filled in. |
| `--start <RFC3339>`            | Start of the window (default: 24 hours before `--end`)                                                                                                            |
| `--end <RFC3339>`              | End of the window (default: now)                                                                                                                                  |
| `--active-at <RFC3339>`        | Show the alerts active at that moment. Not with `--start` or `--end`.                                                                                             |
| `--source <mode>`              | Composite monitors only: `Recorded`, `Auto`, `ForceSimulated`                                                                                                     |
| `--format json\|csv`, `--json` | Output format. JSON has `alerts`, `evalWindow`, `evaluationIntervalSeconds` and `warnings`.                                                                       |

Input: the versioned example under `monitor create`.

Example output (illustrative values):

```text
1 alert(s) between 2026-12-01T00:00:00Z and 2026-12-02T00:00:00Z, sampled every 60s
START                 END                   LEVEL  ACTIVE  VALUES
2026-12-01T09:14:00Z  2026-12-01T09:21:00Z  Error  no      pod=web-1
```

An empty result prints `No alerts.` and a reminder that it does not tell a
healthy monitor from an input query that returned no rows. Server warnings print
as `<code>: <message>` above the table.

Errors: `--active-at cannot be combined with --start or --end.`; an `--file` that
is not a JSON object, or that uses the legacy shape (`definition` or
`actionRules`), so a legacy `view --json` file cannot be previewed; a 422 for an invalid definition; the not-enabled error
when the preview API is off for your account.

## Shared actions

**Experimental.** Shared actions (email, webhook, Slack, PagerDuty) are bound
to monitors by ID in `sharedActions`. An action that belongs to one monitor
alone is shown by `monitor view`, not here. All of these commands need the
monitor actions API on your account, otherwise the not-enabled error.

### monitor action list

```bash
observe monitor action list --type Webhook --sort -updatedAt
```

| Flag                           | Description                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `-m, --match <text>`           | Name substring                                                               |
| `--type <type>`                | `Email`, `PagerDuty`, `Slack` or `Webhook`                                   |
| `-l, --limit <n>`              | 1-1000, default 200                                                          |
| `--offset <n>`                 | Skip this many results                                                       |
| `-s, --sort <field>`           | `id`, `name`, `type`, `createdAt`, `updatedAt`; prefix `-` for descending    |
| `--fields <list>`              | Comma-separated: `id`, `name`, `type`, `description`, `managed`, `updatedAt` |
| `--format json\|csv`, `--json` | Output format                                                                |

### monitor action view

```bash
observe monitor action view 7001 --json > action.json
```

Takes an action ID. Flags: `--format json|csv`, `--json`. Webhook header values
the server masks print as `***REDACTED***`: those stored with redact set, and
those where redact was omitted, unless the header name is safe-listed.

### monitor action create

```bash
observe monitor action create --file action.json
```

| Flag            | Description                          |
| --------------- | ------------------------------------ |
| `--file <path>` | JSON file with the action (required) |
| `--json`        | Print the created action as JSON     |

`name` (unique in the workspace) and `type` are required. An Email action takes
an `email` object; the other types take `webhook` and have no default body, so
send the whole payload. A masked header is refused.

```json
{
  "name": "oncall",
  "type": "Email",
  "email": {
    "addresses": ["oncall@example.com"],
    "subject": "Alert",
    "body": "{{.Description}}"
  }
}
```

Output: `Monitor action 7001 created.` To copy an action, `view --json`, change
the name and create it.

### monitor action update

```bash
observe monitor action update 7001 --file patch.json
```

| Flag            | Description                                             |
| --------------- | ------------------------------------------------------- |
| `--file <path>` | JSON merge patch, or an edited `view --json` (required) |
| `--json`        | Print the updated action as JSON                        |

Omitted fields keep their value, objects merge, arrays replace and `null` resets
a field. Read-only fields are ignored. The change reaches every monitor that
binds the action from its next notification on. A header sent back as
`***REDACTED***` keeps its stored value, unless the patch also changes
`webhook.url`: then enter the header's value again.

```json
{ "email": { "subject": "[prod] Alert" } }
```

Output: `Monitor action 7001 updated.`

### monitor action delete

```bash
observe monitor action delete 7001 --yes
```

| Flag        | Description                                                                   |
| ----------- | ----------------------------------------------------------------------------- |
| `-y, --yes` | Skip the confirmation prompt (required when stdin is not a terminal)          |
| `--force`   | Unbind the action from every monitor and dataset that uses it, then delete it |
| `--json`    | Print `{ "success": true, "id": "7001" }`                                     |

The delete is refused with a 409 while a monitor binds the action, a dataset
sends its unhealthy notification through it, or it is the account default. The
error is followed by a hint to run `monitor action dependents`. With `--force`, a
monitor left with no actions keeps alerting but notifies no one.

Output: `Monitor action 7001 deleted.`

### monitor action dependents

List what a delete would affect: the monitors that bind the action and the
datasets that send their unhealthy notification through it.

```bash
observe monitor action dependents 7001
```

Flags: `--limit <n>`, `--offset <n>`, `--format json|csv`, `--json`.

Output starts with `Action 7001: <n> monitor(s), <n> dataset(s)`, then a table.
Warnings say when dependents are hidden from you, or when the action is the
account's default unhealthy-dataset notification.
