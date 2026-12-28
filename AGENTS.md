# Agents.md

Guidelines for AI agents working in this codebase.
Keep this file up to date.

## Git Workflow

When developing features or fixes in this project, always use the following skills:

- **`/branch`** — before starting any new feature or fix, use the branch skill to create a properly prefixed branch.
- **`/commit`** — when committing changes, use the commit skill to produce conventional commit messages with the correct format and scope.

## Project Overview

This is the Observe CLI (`observe`), a command-line interface for interacting with Observe Inc's observability platform.

### Tech Stack

- **Runtime**: Bun (Node.js compatible)
- **CLI Framework**: [@stricli/core](https://github.com/bloomberg/stricli) - type-safe CLI builder
- **Language**: TypeScript
- **API Communication**:
  - GraphQL (via `@graphql-codegen/cli`) for metadata queries
  - REST (via OpenAPI Generator) for data export/queries
  - Observe API requests send `User-Agent: observe-cli-ts/<version>` (legacy Go CLI uses `observe-cli/<version>`)
  - When run inside an AI agent host, a second product token is appended: `caller/<slug>` (detected via `@vercel/detect-agent`; override with standard `AI_AGENT=<slug>`)

### Project Structure

```
src/
├── app.ts              # Main application routes
├── bin.ts              # Entry point
├── context.ts          # CLI context (process, env)
├── commands/           # CLI commands organized by resource
│   ├── alert/          # Alert commands (list, view)
│   ├── apm/            # APM commands: service list, environment list, invocation-graph; service-health list, service-alert list, service-monitor list, trace-level-graph (experimental: gated + hidden)
│   ├── monitor/        # Monitor commands
│   │   └── mute/       # Monitor mute commands (list, view, create, update, delete)
│   ├── auth/           # Auth commands (configure, login, logout, status)
│   ├── cli/            # CLI management (install, uninstall, upgrade)
│   ├── content/        # Content pack management (experimental: gated + hidden)
│   │   ├── host/       # Host Explorer (install, view)
│   │   ├── kubernetes/ # Kubernetes Explorer (install, view)
│   │   └── tracing/    # Trace Explorer (install, view)
│   ├── dashboard/      # Dashboard commands (list, view, create, update, delete) (experimental: gated + hidden)
│   ├── dataset/        # Dataset commands (list, view); correlation-tag list, create, delete (experimental: gated + hidden)
│   ├── datastream/     # Datastream commands (create, list, view, update)
│   ├── docs/           # Documentation commands (search)
│   ├── inbound-share/  # Snowflake inbound-share commands: setup, token, offers, register, shares, tables and their datasets (experimental: gated + hidden)
│   ├── ingest-token/   # Ingest token commands: create, view, list, update, delete (experimental: gated + hidden)
│   ├── instrumentation/ # OpenTelemetry readiness: audit (CI lint, exit codes) (experimental)
│   ├── metric/         # Metric commands (list, view)
│   ├── skill/          # AI agent skill commands (list, view, install, update)
│   ├── source-dataset/ # Source dataset commands: list, view, create, update, delete (experimental: gated + hidden)
│   ├── storage-integration/ # Storage integration commands: list, view (experimental: gated + hidden)
│   ├── tag/            # Tag commands (list); also aliased as `tag-key` (hidden)
│   ├── tag-value/      # Tag value commands (list)
│   ├── user/           # User commands: create, update, resend-invitation (experimental: gated + hidden)
│   ├── query.ts        # OPAL query execution
│   └── help.ts         # Help command
├── gql/                # GraphQL layer
│   ├── generated/      # Auto-generated types (DO NOT EDIT)
│   ├── authtoken/      # Auth token mutations
│   ├── content/        # Content pack queries/mutations
│   ├── dataset/        # Dataset queries
│   ├── datastream/     # Datastream queries/mutations
│   ├── metric/         # Metric queries
│   ├── workspace/      # Workspace queries
│   ├── gql-request.ts  # GraphQL client/executor
│   └── gql-codegen.config.ts  # Codegen configuration
├── rest/               # REST API layer
│   ├── generated/      # Auto-generated client (DO NOT EDIT)
│   ├── dashboard/      # Dashboard list/get/create/update/delete wrappers
│   ├── client.ts       # REST client factory
│   └── config.yaml     # OpenAPI generator config
└── lib/                # Shared utilities
    ├── auth/           # Auth flows (browser login, device code, server discovery)
    ├── formatters/     # Output formatting (table, csv, colors, date, object, value)
    ├── config.ts       # Config loading (~/.observe/)
    ├── constants.ts    # CLI version and constants
    ├── state.ts        # CLI state management
    ├── telemetry.ts    # Usage telemetry
    ├── update-check.ts # CLI update checker
    ├── binary.ts       # Binary/executable utilities
    ├── shell.ts        # Shell command utilities
    ├── parsers.ts      # Input parsing utilities
    ├── list-command.ts # List-command kit: defineListCommand (see "List commands" below)
    ├── cel.ts          # CEL expression support
    ├── writer.ts       # Output writer
    ├── stricli-wrappers.ts # defineCommand/defineRoutes (use these, not stricli's builders directly)
    ├── experimental.ts # Experimental-command feature (env gate, badge, hide)
    └── format-error.ts # Error formatting

scripts/                # Build, release and tooling scripts; `bun run new-command` scaffolds a command (see "Adding or changing a command")
```

### Adding or changing a command

Follow `.agents/skills/cli-command-lifecycle/SKILL.md`. It covers a new
command, an experimental command, and a change to an existing command.

Scaffold a new command with `bun run new-command <resource> <command>
[--list] [--experimental] [--dry-run]`. It writes the command and its test,
registers the route (in `src/commands/<resource>/index.ts`, and in
`src/app.ts` for a new resource), and prints the manual steps left. It plans
every write first and refuses, writing nothing, when a file or route already
exists. `--list` generates a list-kit command; `--dry-run` only prints the
plan.

### List commands

Every `list` command is built with `defineListCommand` from
`src/lib/list-command.ts` (the kit). The command declares its columns, flags
and a `fetchPage` function; the kit owns `--format table|json|csv`, `--json`,
`--limit`/`--offset`, the exact json and csv output, status lines, pagination
hints (on stderr for json and csv), the empty-result message and the
`Error: ...` line with exit code 1. The reference command is
`src/commands/dashboard/list.ts`.

A command that needs more than that uses one of the kit's hooks: `status`,
`summary` and `exampleEnvelope` with `ListPage.envelope`, `json`,
`defaultFormat`, `parseLimit`, and an omitted `defaultLimit` (for a command
that fetches everything). Do not add a parallel output path in the command.

`src/commands/list-commands.test.ts` enforces this. Every `list` route must
use the kit or be in `EXEMPT_LIST_ROUTES`, which pins the exempt routes and
gives the reason for each. Add a route there only with a reason the kit cannot
cover. Every kit command, whatever its name, also needs a `FIXTURES` entry (its
exact json and csv) and a `LIMITS` entry (its `--limit` bounds); when a
`FIXTURES` entry is missing, the test failure prints the strings the route
produces.

### REST-Backed List Commands

`dataset list`, `metric list`, `tag list`, and `tag-value list` are all
backed by REST endpoints:

| Command          | Endpoint                                                             |
| ---------------- | -------------------------------------------------------------------- |
| `dataset list`   | REST `/v1/datasets` (`DatasetApi.listDatasets`)                      |
| `metric list`    | REST `/v1/metrics` (`MetricsApi.listMetrics`)                        |
| `tag list`       | REST `/v1/tags` (`TagsApi.listDatasetTags`, `kind == "Correlation"`) |
| `tag-value list` | REST `/v1/tags/values` (`TagValuesApi.searchTagValues`)              |

Each command's REST helper lives in `src/rest/<resource>/list-<resource>.ts`
and stays a thin wrapper around the generated client: it accepts API
parameters (`filter`, `orderBy`, `query`, `mode`, `limit`, `offset`) and only
projects the response into the command's row shape. The command (consumer)
builds those parameters from user flags such as `--match` and
`--correlation-tag-key`/`--correlation-tag-value` using the CEL helpers in
`lib/cel.ts` (`celFuzzyContains`, `celMatchesInsensitive`,
`celHasCorrelationTag`, and `combineFilters` to AND clauses together). This CEL
layer does not replicate the JS query-util ranked-search scoring engine.
Backends are injected via each command's `deps` parameter so tests can stub
them without mutating the global environment.

### OpenTelemetry Support Manifest (`instrumentation`)

`observe instrumentation audit` (non-interactive, CI) assesses each detected application against a bundled
OpenTelemetry support manifest instead of hand-written rules. The manifest is
the single source of truth for auto-instrumentation availability, per-signal
SDK stability, runtime-version support, and per-library version compatibility.
Severity and guidance live in the CLI (`findings.ts`), not in the manifest.

- **Detection** lives in `src/lib/instrumentation/`:
  - `detectors/*.ts` — one per ecosystem (Node, Python, Java, .NET, Ruby, PHP,
    plus marker-only `native.ts` for Go/Rust/Erlang/C++/Perl). Every detector
    goes through `createCandidate` in `detectors/common.ts`. A candidate needs
    build evidence that it runs: .NET test projects (`Microsoft.NET.Test.Sdk`,
    `IsTestProject`) and class libraries are skipped, except ASP.NET (.NET
    Framework) web applications, which IIS hosts as libraries and are recognized
    by the web application project type GUID or a `Global.asax`. Legacy .NET
    projects read `<TargetFrameworkVersion>` and `packages.config` (development
    dependencies excluded); Gradle build logic
    (`kotlin-dsl`, `java-gradle-plugin`) is skipped, and library modules
    (`java-library`, `micronaut.library`) count only with a `main`. Java
    frameworks are matched on coordinates, never on prose. Ruby gems in
    development/test groups and Gradle `compileOnly`/annotation processors are
    not runtime dependencies. A Node workspace root (`workspaces` in
    `package.json`, or a sibling `pnpm-workspace.yaml`) needs a `start`/`serve`
    script or `bin` to count as an application; `main` alone (usually
    `npm init`'s `index.js` default) does not, since its members are the
    applications. Recursive source
    inspection uses `findOwnedProjectFiles`: a nested manifest for the same
    ecosystem starts a new project boundary, while manifests and source files
    from other ecosystems do not interfere with polyglot projects. File-name
    conventions are runnable evidence only inside the owning project boundary.
    Native applications are executable targets, not arbitrary source trees.
    `discovery/bazel/` parses a bounded offline Starlark subset for C++, Go,
    Python, Java, and Rust binary rules, including conventional `*_binary`
    wrappers. It tracks nearest `MODULE.bazel`/`WORKSPACE` ownership, canonical
    labels, literal attributes, static discovery completeness, and unevaluated
    macro diagnostics. Proven `testonly = True` targets are excluded; names are
    not used to guess whether a target is a test. When no ancestor `pom.xml`,
    `build.gradle*` or `pyproject.toml` gives a version, Java and Python targets
    take it from their workspace's Bazel config: `--java_runtime_version` on an
    unconditional `build`/`common` line of `.bazelrc` (`11`, `remotejdk_21`;
    `local_jdk` stays unknown), and for Python the `.bazelrc` `python_version`
    flag, then the default `python.toolchain` in `MODULE.bazel`. Config-specific
    lines and imported rc files are not followed. Bazel dependencies are not
    read; use `--sbom`. CMake `add_executable`, Cargo
    bins, and Go `package main` commands use the same discovery provenance model.
  - `graph/` — normalized rooted dependency graphs. `uv.lock` and pnpm workspace
    providers preserve transitive, optional, peer, and development edges;
    traversal excludes development/test/build edges and retains shortest runtime
    paths plus immediate parents. npm uses Arborist's virtual lockfile tree in the
    audit command, loaded once from the nearest ancestor `package-lock.json`
    (npm writes one at the workspace root) and rooted at the member's own node;
    a directory the lockfile does not install gets no graph and keeps its
    declared ranges, and an unloadable lockfile raises `LOCKFILE_UNPARSEABLE`.
    Workspace and `file:` Links are collapsed onto their target package so its
    dependencies are traversed. Lockfile version fallback (`yarn.lock` and
    others) reads only the application's own directory. The pnpm provider resolves
    aliases (`string-width-cjs: string-width@4.2.3`) to the real package, and
    `file:`/`link:` references that are not workspace importers (vendored
    tarballs) to their package entries. CycloneDX JSON is accepted
    through `--sbom`: on its own it is audited standalone (no filesystem scan;
    the runtime is inferred from the components' purls and the app synthesized
    from the SBOM), and with `--app` it replaces that one detected candidate's
    graph. An SBOM is used only when passed; it is never discovered on disk.
    Its SHA-256 is recorded in the graph provenance. A root component repeated
    inside `components` (as `cdxgen` writes it) is the root, not a duplicate.
    A complete graph replaces declared dependencies but keeps framework
    references (`Microsoft.AspNetCore.App`), which ship with the runtime and
    never appear in a package SBOM. `--resolve` explicitly enables a locked,
    offline `go list`, spawned by absolute path (never from inside the
    project) with an allowlisted environment. Java build tools are never run:
    Maven and Gradle load repository-controlled code before resolving, so Java
    graphs come from `--sbom`. Rust is not resolved: it is SDK-only with no
    cataloged libraries, so a graph changes no verdict, and `cargo metadata`
    runs repository-configured `rustc` wrappers. `resolveNative()` returns a
    graph or a `RESOLVE_FAILED` diagnostic for Go, `RESOLVE_UNSUPPORTED` for
    Java and Rust, and null for runtimes it does not resolve.
    Partial graphs resolve a declared range to the graph's shallowest node of
    the same name rather than assessing the library twice.
    Every graph reports `resolved-graph`, `partial-graph`, or `inventory-only`
    completeness and records provider/path provenance.
  - `lockfiles.ts` — inventory fallback for ecosystems without a graph provider.
    A resolved version sets `resolvedVersion` + `sourceKind: "lockfile"` and wins
    over the manifest range. An unparseable lockfile raises
    `LOCKFILE_UNPARSEABLE` and falls back to declared ranges.
  - `runtime-version.ts` — runtime version from `.nvmrc`, `.ruby-version`,
    `.python-version`, `.tool-versions`, `runtime.txt`, or a Dockerfile `FROM`
    tag when the manifest declares none. Manifest wins, then version file, then
    Dockerfile. A Gemfile `ruby` directive counts only when it pins an exact
    version; a constraint (`~> 3.2`) defers to the version files. Bazel
    workspace versions are kept when the ecosystem detector at the same path
    found none. When the application's own directory has none,
    `inheritedVersionFile()` walks parent directories up to the scan root for
    the files whose tools do the same (`.nvmrc`, `.node-version`,
    `.ruby-version`, `.python-version`, `.java-version`, `.tool-versions`);
    Dockerfiles, `runtime.txt` and `.sdkmanrc` describe one directory and are
    never inherited. Recorded as `Evidence { kind: "runtime-version" }`.
  - `findings.ts` — rule table `OTEL001..OTEL031` and `deriveFindings()`. Rule
    IDs are stable (never renumber); severities are policy and may change.
    OTEL011 and OTEL014 are retired; never reuse their IDs.
  - `formats/sarif.ts`, `formats/github.ts` — SARIF 2.1.0 and GitHub workflow
    command output for `audit --format`.
- **Runtime layer** lives in `src/lib/instrumentation/manifest/`:
  - `schema.ts` — manifest v1/v2 types + strict zod validator (unknown keys fail).
    V2 supports multiple native/external options with independent ranges,
    activation metadata, and prerequisites. Do not mix scalar fields and options.
  - `otel-support-manifest.yaml` — the committed, hand-maintained data file (Bun
    inlines the YAML import at build; validated by zod at load). Missing
    `supportedVersions` means unknown, never wildcard support.
  - `load.ts` — `loadManifest()`, `manifestInfo()` (schemaVersion, generatedAt,
    sha256, origin) which every result carries, and `setManifestOverride()` for
    `audit --manifest <file>` and tests. No network I/O.
  - `version-grammar.ts` — per-ecosystem version matching. The declared spec is
    expanded to the full range it admits and compared as a set:
    `in-range` (subset), `overlap` (partial), `out-of-range` (disjoint),
    `unknown` (unparseable). `normalizeRuntimeVersion()` handles .NET TFMs,
    legacy Java `1.x`, and version-file prefixes. Maven/NuGet release
    qualifiers (`-jre`, `.Final`, `-RELEASE`) mean the release, not a
    pre-release. Composer `~X.Y` admits up to the next major. Spring starter
    and `-bom` aggregators apply to Maven only.
  - `check.ts` / `profile.ts` — `checkCompatibility()` → `CompatibilityProfile`
    with `packages.supported` / `unsupported` (with `reason`) / `unverified`.
    `unknown` is never filed as supported. Explicit catalog options are evaluated
    even for SDK-only runtimes and dependencies classified as `other`. Known
    option ranges form a union, preserving gaps and per-option setup requirements;
    identical ranges appear once. Separate instrumentation packages for
    different parts of one library (aiohttp's client and server) are separate
    options. The profile records `catalogedPackages` for the runtime, which the
    renderer reads instead of the loaded manifest.
    A package or option's `runtimeVersions` narrows the runtime versions its
    instrumentation runs on (.NET-only vs .NET Framework-only); when no option
    runs on the app's runtime the library is unsupported with reason
    `runtime-unsupported` (OTEL010), suppressed when OTEL002 already reports the
    runtime. `normalizeRuntimeVersion()` maps `net48`/`net472` and `v4.8` to
    semver.
    Result schema v6 reports normalized options and activation as not assessed.
    Support is not proof of enablement or telemetry delivery; opt-in is not a failure.
    `activation: manual` marks instrumentation the app must wire into its own
    code. Go catalogs contrib and library-native instrumentation this way; the
    Go detector reads direct `go.mod` requirements (not `// indirect`, not the
    standard library) and skips modules whose only `main` files carry Go's
    `// Code generated ... DO NOT EDIT.` marker (build products such as the OTel
    Collector Builder output). On SDK-only runtimes manual libraries are
    summarized in OTEL004 instead of per-library OTEL015/OTEL017. Runtime
    metrics are reported only as available/unavailable; the manual wiring is
    implied by the SDK-only model. Compile-time Go instrumentation is not
    cataloged.
- **`audit` exit codes**: 0 completed analysis below `--fail-on` (default
  `error`), 1 findings at the threshold, 2 tool error: unreadable path or
  manifest, project-level error diagnostic (incomplete scan, unreadable
  metadata), or no candidates. `--fail-on none` cannot suppress tool errors.
  SARIF and GitHub output carry findings only, so for these exits the reason
  goes to stderr as `{"error":{"message":...}}`. A candidate's own error
  diagnostics become OTEL030 findings so one broken application never hides
  the verdicts for the rest of a monorepo.
- **Application ids**: the directory relative to the scan root (`.` for the
  root), plus `:<target>` for Bazel and CMake binaries, since a directory can
  gain targets. No language prefix and no build-file name. Only applications
  that would share an id get a qualifier, and only one that tells them apart:
  language first, then project file basename (`qualifySharedIds` in
  `detect.ts`). The table, JSON, SARIF and `--app` all use the same id.
- **`audit --app`** matches an id exactly. With `--app`, project
  diagnostics are limited to the selected application's directory (pathless
  ones kept). An unknown id lists every id in projects of up to 10
  applications, otherwise only the ids containing what was typed.
- **Scanning** (`snapshot.ts`): hidden directories and `IGNORED_DIRECTORIES`
  are skipped, as is the Go module cache — directories named `<module>@<version>`
  (matched by the `@v<digit>` marker) are downloaded dependencies, not the
  project's applications, wherever the cache (`GOMODCACHE`/`$GOPATH/pkg/mod`)
  lives. `--exclude` adds root-relative directories. Metadata files are
  read during the walk; other text files are read lazily on first `content`
  access. Per-candidate path lookups go through `file-index.ts` (memoized per
  file array) and shared lockfiles are parsed once via `parseSnapshotFile`;
  never add a linear `snapshot.files` scan inside a per-candidate loop.
- **Maintenance**: edit `otel-support-manifest.yaml` by hand to add or update
  runtimes and packages. There are no offline generation scripts, no evidence
  file, and no provenance/citation tracking. The schema (zod) validates shape at
  load; `bun run test:otel-manifest` validates ranges and invariants offline. Do
  not add hardcoded library lists or language-specific source parsers to the
  runtime. AI-assisted maintenance uses
  `.agents/skills/maintain-otel-manifest/SKILL.md` in the current session.
  Uncataloged libraries are left unassessed (no per-library finding); the
  catalog is the sole authority on what can be assessed. Name matching is
  per ecosystem (PyPI per PEP 503) plus each entry's `aliases`; do not add
  alias tables in code. Unknown upstream ranges
  for a cataloged library produce `OTEL015`, distinct from unknown application
  versions. `OTEL014` (catalog miss) is retired; never reuse the ID.
- **Review**: PR CI runs credential-free deterministic checks (typecheck, lint,
  format, `bun test src`). Optional Bugbot guidance is in `.cursor/BUGBOT.md`;
  installation and failing-check behavior require repository configuration. No
  auto-merge or autofix.

### Command Pattern

Commands follow this structure:

```typescript
import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";

interface CommandFlags {
  // flag definitions
}

async function commandFn(
  this: LocalContext,
  flags: CommandFlags,
): Promise<void> {
  const { process } = this;
  const config = loadConfig();
  // implementation
}

export const myCommand = defineCommand({
  loader: async () => commandFn,
  parameters: {
    flags: {
      /* flag definitions */
    },
    aliases: {
      /* short aliases */
    },
  },
  docs: { brief: "Description" },
});
```

### GraphQL Pattern

1. Define query in `.graphql` file
2. Create TypeScript wrapper that:
   - Imports generated types from `../generated/graphql`
   - Uses `executeGraphQL()` from `../gql-request`
   - Exports typed result interfaces

### TypeScript Type Conventions

**Use object parameters for functions with multiple arguments**: When a function takes more than one argument, use an object parameter instead of positional arguments.

```typescript
// ✅ Good - object parameter
async function performLogin({
  serverUrl,
  port,
  onSuccess,
}: {
  serverUrl: string;
  port: number;
  onSuccess: () => void;
}) {
  // ...
}

// ❌ Avoid - multiple positional arguments
async function performLogin(
  serverUrl: string,
  port: number,
  onSuccess: () => void,
) {
  // ...
}
```

**Use inline types for object parameters**: Define types inline in the function signature. Only create separate interfaces/types when they need to be exported or reused elsewhere.

```typescript
// ✅ Good - inline type definition
async function fetchServers({
  accountServerUrl,
  port = 8085,
}: {
  accountServerUrl: string;
  port?: number;
}) {
  // ...
}

// ❌ Avoid - unnecessary separate interface
interface FetchServersOptions {
  accountServerUrl: string;
  port?: number;
}

async function fetchServers({
  accountServerUrl,
  port = 8085,
}: FetchServersOptions) {
  // ...
}
```

**Prefer inferred return types**: Let TypeScript infer return types. Explicit return types are only needed when:

- The inference would be incorrect or too wide
- You're defining a public API that needs documentation
- The function is recursive

```typescript
// ✅ Good - let TypeScript infer the return type
async function fetchDatasets(config: Config) {
  const response = await executeGraphQL(...);
  return response.data.datasets;
}

// ❌ Avoid - unnecessary explicit return type
async function fetchDatasets(config: Config): Promise<Dataset[]> {
  // ...
}
```

**Use generated types directly**: When working with GraphQL or REST codegen, import and use the generated types directly. Do NOT recreate similar type definitions manually.

```typescript
// ✅ Good - use generated types directly
import type { DatasetFieldsFragment, MetricSearchQuery } from "../generated/graphql";

function processDataset(dataset: DatasetFieldsFragment) { ... }

// ❌ Avoid - recreating types that already exist in generated code
interface Dataset {
  id: string;
  name: string;
  // ...duplicating what's already generated
}
```

**Extracting nested types**: Use TypeScript utility types to extract nested types from generated queries rather than defining new interfaces:

```typescript
// ✅ Good - extract type from generated query
type MetricMatch = MetricSearchQuery["metricSearch"]["matches"][number];

// ❌ Avoid - manually defining what's already in generated types
interface MetricMatch {
  metric: { name: string; ... };
}
```

### Metric-Specific Patterns

**Important**: Metrics don't have a direct "get by ID" query. Use `metricSearch` with exact name matching:

```typescript
// In get-metric.ts
const match =
  response.data.metricSearch.matches.find(
    (m) => m.metric.name === name || m.metric.nameWithPath === name,
  ) ?? null;
```

**Heuristics**: When requesting metric heuristics, you MUST specify `globalLimit`:

```typescript
heuristicsOptions: {
  inclusionOption: "Everything",
  globalLimit: "100",  // Required!
}
```

**Tags**: The `MetricTagPath` type has `column` and `path` fields directly (not nested). When defining column types for tags table, use a simple interface:

```typescript
interface MetricTag {
  column: string;
  path: string;
}
const tagColumns: ColumnDef<MetricTag>[] = [...]
```

### Output Formatting

- Use `formatTable()` from `lib/formatters/table` for tabular output
- Support `--format json|csv` flags for machine-readable output
- Use `chalk` for colored terminal output

### Configuration

User credentials stored in `~/.observe/config.json`:

- `customerId`: Observe customer ID
- `token`: API token (managed via `auth login` or `auth configure`)
- `domain`: API domain
- `tokenId`: Token identifier (optional)
- `apiUrl`: API URL override (optional)

### Running Commands

```bash
# Development
bun run src/bin.ts <command>

# Examples
bun run src/bin.ts auth login
bun run src/bin.ts auth status
bun run src/bin.ts dataset list --match "logs"
bun run src/bin.ts dataset view <dataset-id>
bun run src/bin.ts datastream list
bun run src/bin.ts datastream create --name "my-stream"
bun run src/bin.ts ingest-token list
bun run src/bin.ts metric list --match "cpu"
bun run src/bin.ts metric view CPUUtilization
bun run src/bin.ts alert list
bun run src/bin.ts skill list
bun run src/bin.ts content host install
bun run src/bin.ts content kubernetes install
bun run src/bin.ts tag list --match "host"
bun run src/bin.ts tag-value list --match "checkout"
bun run src/bin.ts dashboard list --match "kubernetes"
bun run src/bin.ts dashboard view <dashboard-id> --json
bun run src/bin.ts docs search "how do I create a monitor"
bun run src/bin.ts query --input <dataset-id> --pipeline "limit 10"
```

### Code Generation

```bash
# GraphQL types (requires OBSERVE_GQL_TOKEN in .env)
bun codegen:gql

# REST client
bun codegen:rest

# Both
bun codegen
```
