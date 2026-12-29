import { isDiagnosticArtifactPath } from "./relay/archive";

// Roles are independent: the loader needs some answer helpers that publication refuses,
// while publication includes schemas that the loader does not use.
const sharedModules = new Map<string, Readonly<{ loaderAllowed: boolean; publicSourceAllowed: boolean }>>([
  ...([
    ["better-as-code-switch", true, true],
    ["finding-audience-switch", true, true],
    ["finding-activity-switch", true, true],
    ["untrusted-content-switch", true, true],
    ["categories", true, true],
    ["source-notes/types", true, false],
    ["source-notes-schema", true, true],
    ["wire-schemas", true, true],
    ["fix-outcome-format", true, true],
    ["questions", true, false],
    ["finding-identity", true, false],
    ["finding-verdict-schema", true, true],
    ["structure-schema", true, true],
    ["check/constants", true, false],
    ["check/window-text", true, false],
    ["check-fix/types", true, true],
    ["finding-quality/opinion-schema", true, true],
    ["split-check/schema", true, true],
    ["headlines/question-suffix", true, true],
    ["headlines/attachment", true, false],
    ["headlines/types", true, true],
    ["headlines/schema", true, true],
    ["headlines/output", true, false],
    ["headlines/answer", true, true],
    ["headlines/estimate", true, false],
    ["headlines/structure-input", true, false],
    ["headlines/input", true, false],
    ["question-categories", true, true],
    ["check-schema", false, true],
    ["judge-schema", false, true],
    ["project-architecture", true, true],
  ] as const).map(([path, loaderAllowed, publicSourceAllowed]) =>
    [`packages/core/src/analysis/${path}.ts`, { loaderAllowed, publicSourceAllowed }] as const),
  ["packages/core/src/proposals/explanation-schema.ts", { loaderAllowed: true, publicSourceAllowed: true }],
  // Capture uses these matching rules in the plaintext relay and its reproducible
  // source. Instruction bytes stay encrypted; the customer CLI still refuses this module.
  ["packages/core/src/requests/disclosure.ts", { loaderAllowed: true, publicSourceAllowed: true }],
  ...["findings/fingerprint", "findings/merge-reports", "findings/activity", "findings/audience", "findings/identifier-titles",
    "findings/match-by-id", "conventions/file-permissions", "conventions/read-paths", "conventions/file-pattern-data",
    "conventions/read-limits", "conventions/layouts-switch", "conventions/importer-coverage-switch", "conventions/content-secrets", "conventions/test-paths", "conventions/marker-data",
    "repo-folder", "trim-slashes", "parallel-pass-settings", "wording", "ci/setup-files", "run-limits"].map(path =>
    [`packages/core/src/${path}.ts`, { loaderAllowed: true, publicSourceAllowed: true }] as const),
]);

// Every public runtime module is reviewed by name. A new name fails closed even if
// its export looks public or a bundler would discard its private implementation.
const cliModules = new Set([
  ...["agent-folder", "analysis-selection", "analysis-preview", "analysis-progress", "analysis-reader", "analysis-proposal", "api-types", "api", "browser", "claude-code-permission",
    "commands/analyze", "commands/finding", "commands/login", "commands/logout", "commands/optimize", "commands/skipped", "ci-evidence", "ci-unchanged",
    "ci-setup", "ci-setup-delivery", "ci-setup-files", "ci-setup-gh", "ci-setup-workflow",
    "compatibility", "completion-delivery", "completion-recovery", "context", "credentials", "development-relay", "email-sign-in",
    "analysis-coverage", "analysis-warnings", "cost-curve-eval", "cost-curve-local", "cost-curve-relay", "cost-curve-report", "cost-curve-run",
    "cost-curve-state", "cost-curve-vizier", "cost-curve-worktrees", "finding-details", "max-dollars",
    "runs", "failure-summary", "finding-display", "finding-lookup", "finding-settings", "fix-requests", "git", "help", "intake-payload", "json-output", "main",
    "mcp-analysis-jobs", "mcp-analysis-markers", "mcp-failure", "mcp", "output", "prior-completion", "relay-check", "relay-failure", "relay-planning", "relay-preparation", "report-excerpts",
    "proposal-files", "result-check", "results-upload", "saved-results", "scope-choices", "sign-in-input", "sign-in", "skipped-files",
    "suggested-email", "summary", "sent-files-disclosure", "terminal-progress"].map(name => `cli/${name}`),
  ...["analysis-file-source", "analysis-files", "analysis-input", "analysis-history", "analysis-results", "completion-lock", "completion-input", "completion", "cost-curve-git", "durable-write", "experiment-lock", "folder-path", "git-ignore", "git", "git-blobs",
    "gitignore-output", "ignored-files", "legacy-reports", "local-folder-id", "optional-check-file", "output-paths", "proposal-refusal", "public-results", "result-receipt", "release-metadata", "release",
    "repository-root", "reservation-lease", "settings", "snapshot", "storage-identity", "config-directory"].map(name => `adapters/${name}`),
  ...["agent-choice", "agent-proposal", "analysis-command", "analysis-limits", "attestation", "capture-dispatch", "cli-api-messages", "cli-command", "cli-command-message", "cli-refusals", "cli-version", "committed-input", "console-url",
    "console", "cost-curve-text", "email-sign-in-messages", "engine", "execution-placement", "findings", "fix-requests", "messages",
    "plugin-runtime", "private-carrier", "project-architecture", "public-report", "rate-limit", "relay-hostnames", "relay-binding-constants", "relay-concurrency", "relay-start-settings", "relay-tracked-quota", "release-key", "runtime-environment", "scope-choice", "selection-metadata",
    "selection-offer", "sent-files", "staging-carrier-payload", "tls-identity-binding-value"].map(name => `contract/${name}`),
  ...["analysis-client", "analysis", "attestation", "attestation-error", "certificate-algorithms", "certificate-path", "channel-binding", "channel-exporter",
    "cli-api", "client", "connection-exchange", "connection", "console", "delivery-exchange", "loopback",
    "production-attestation", "relay-tls", "trust/hardware", "trust/policy", "trust/production", "trust/schema"].map(name => `gatekeeper/${name}`),
  ...["base64url", "http-response", "kms", "tls-exporter"].map(name => `transport/${name}`),
  "bundle/seal/planned-calls", "bundle/seal/signature",
  ...["client", "contract", "policy", "state", "worker"].map(name => `packages/setup-pings/src/${name}`),
  ...["ci/setup-files", "run-limits", "contracts/agent-choice", "contracts/agent-proposal", "contracts/analysis-context", "contracts/analysis-protocol", "contracts/analysis-planning",
    "contracts/analysis-completeness", "contracts/analysis-result-limits", "contracts/analysis-selection", "contracts/analysis-source", "contracts/analysis-size", "contracts/bounded-chunks",
    "contracts/cost-curve", "contracts/delta", "contracts/execution-request", "contracts/file-refusal", "contracts/finding-assessment", "contracts/file-safety", "contracts/files", "contracts/finding-activity",
    "contracts/intake-finding", "contracts/model-call-identity", "contracts/model-errors", "contracts/call-refusal", "contracts/module-resolution", "contracts/planned-call-description",
    "contracts/public-report-schema", "contracts/public-report", "contracts/relay-analysis", "contracts/resolve-read-notices", "contracts/result-limits", "contracts/saved-analysis-placement",
    "contracts/selection-paths", "cost-curve/measurements", "cost-curve/switch", "data/finding-types", "errors", "findings/fix-status", "findings/presentation", "findings/sites", "findings/fingerprint",
    "findings/merge-reports", "findings/activity", "findings/audience", "findings/identifier-titles", "findings/match-by-id", "analysis/code-agents/skipped-files",
    "analysis/check-fix/types", "analysis/better-as-code-switch", "analysis/finding-activity-switch", "analysis/finding-audience-switch", "analysis/headlines/types", "analysis/project-architecture",
    "conventions/content-secrets", "conventions/test-paths", "conventions/marker-data", "conventions/read-limits", "conventions/file-permissions", "conventions/file-pattern-data",
    "conventions/read-paths", "conventions/reading-note", "conventions/layouts-switch", "conventions/importer-coverage-switch", "github/repo-key", "github/repo-url", "llm/stable-json", "map-limit",
    "repo-folder", "requests/frame-budget", "requests/planned-limits", "settings", "trim-slashes", "wording"].map(name => `packages/core/src/${name}`),
]);

export const CLI_VIZIER_HELPER = "dist/cli/cost-curve-vizier.py";

function cliModuleAllowed(path: string): boolean {
  if (path === CLI_VIZIER_HELPER) return true;
  if (path.startsWith("dist/")) path = path.slice(5);
  if (path === "gatekeeper/trust/production.json") return true;
  if (!/^[\w@/-]+\.(?:ts|js)$/.test(path)) return false;
  path = path.replace(/\.(?:ts|js)$/, "").replace(/^analysis-core\//, "packages/core/src/")
    .replace(/^setup-pings\//, "packages/setup-pings/src/");
  return cliModules.has(path);
}

export type CliSourceRole = "cli" | "integration";

// Offline integration archives exercise the legacy source runner and development relay.
// This role is separate from publication: normal CLI exports always use cliAllowed.
function integrationModuleAllowed(path: string): boolean {
  if (cliModuleAllowed(path)) return true;
  if (path.startsWith("dist/")) path = path.slice(5);
  path = path.replace(/^analysis-core\//, "packages/core/src/");
  if (path === "packages/core/src/analysis/cost-copy.json") return true;
  if (!/^[\w/-]+\.(?:ts|js)$/.test(path) || /(?:^|\/)(?:instructions|__fixtures__|test-support)(?:\/|$)|\.test(?:-helpers)?\./.test(path)) return false;
  return /^(?:cli\/check|gatekeeper\/model|transport\/private-carrier|scripts\/integration\/(?:relay-server|development-setup))\.(?:ts|js)$/.test(path) ||
    /^(?:adapters\/|core\/|relay\/|bundle\/seal\/|packages\/core\/src\/)/.test(path);
}

export function sourceModuleAllowed(path: string, role: CliSourceRole): boolean {
  const roles = classifySourceModule(path);
  return role === "integration" ? roles.integrationAllowed : roles.cliAllowed;
}

export function integrationScriptImportAllowed(path: string): boolean {
  return /^(?:dist\/)?scripts\/integration\/relay-server\.(?:ts|js)$/.test(path);
}

// Keep the other roles' paths as supplied: resolution and archive byte inspection
// retain their existing owners and their intentionally different permissions.
export function classifySourceModule(path: string): { loaderAllowed: boolean; publicSourceAllowed: boolean; childSourceAllowed: boolean; cliAllowed: boolean; integrationAllowed: boolean } {
  const analysis = /(?:^|\/)packages\/core\/src\/analysis\/(.+)$/.exec(path);
  const loaderAllowed = sharedModules.get(path)?.loaderAllowed ?? !(
    /^(?:core\/|adapters\/(?:source-|instructions|public-instructions)|relay\/(?:sealed-engine|child-module|analysis-child(?:-entry|-ports)?)\.|bundle\/seal\/(?:seal|serialise)\.)/.test(path) ||
    /^packages\/core\/src\/(?!contracts\/|requests\/|llm\/|findings\/(?:presentation|fix-status)\.|data\/finding-types\.|proposals\/explanation\.|structure\/open-structures\.|(?:errors|settings|jaccard|map-limit)\.)/.test(path));
  const publicSourceAllowed = sharedModules.get(path)?.publicSourceAllowed ?? (/^[a-zA-Z0-9_@./-]+$/.test(path) && !path.startsWith("/") &&
    !path.split("/").some(part => !part || part === "." || part === "..") &&
    !/(?:^|\/)(?:node_modules|example-agents|bench|stages|import|importer|ingest|prompts)(?:\/|$)/.test(path) &&
    !/(?:^|\/)descriptions\.json$/.test(path) &&
    !/(?:^|\/)relay\/native\/d2-/.test(path) &&
    !/(?:^|\/)(?:packages\/core\/instructions|bundle\/templates|analysis\/code-agents|analysis\/passes|docs\/plans)(?:\/|$)/.test(path) &&
    !/(?:^|\/)bundle\/(?:text|registry)\.ts$/.test(path) &&
    (!analysis || sharedModules.get(`packages/core/src/analysis/${analysis[1]}`)?.publicSourceAllowed === true));
  return { loaderAllowed, publicSourceAllowed, childSourceAllowed: publicSourceAllowed && !isDiagnosticArtifactPath(path), cliAllowed: cliModuleAllowed(path), integrationAllowed: integrationModuleAllowed(path) };
}
