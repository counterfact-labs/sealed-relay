import { snapshotSettings, type JobSettings } from "@counterfact-labs/analysis-core/settings";
import { z } from "zod";
export { fileScopeEnabled, multiEntryEnabled, scopeChoicesEnabled } from "@counterfact-labs/analysis-core/settings";
export type { JobSettings } from "@counterfact-labs/analysis-core/settings";

export class ProjectKeyMigrationError extends Error {
  readonly reason = "invalid_configuration";
  constructor() {
    super('CF_PROJECT_KEY_MIGRATION must be "new" or an earlier project ID from the Counterfact console. Check the value and run the analysis again.');
  }
}

/** Preview discovery and saved-list admission share the same rollback choice. */
export function filesPreviewEnabled(settings: { CF_FILES_PREVIEW?: string } = process.env): boolean {
  return settings.CF_FILES_PREVIEW !== "0";
}

/** One switch restores result output from before completeness disclosure. */
export function analysisCompletenessEnabled(settings: { CF_ANALYSIS_COMPLETENESS?: string }): boolean {
  return settings.CF_ANALYSIS_COMPLETENESS !== "0";
}

export type InternalCaptureProfile = "internal-full-capture";

/** Internal source captures need the full report while installed per-call releases retain their original output. */
export function releaseRunSettings(settings: JobSettings, options: { wholeAnalysis: boolean; profile?: InternalCaptureProfile }): JobSettings {
  const cost = options.profile === "internal-full-capture" ? settings.CF_COST_FINDINGS ?? "1"
    : options.wholeAnalysis ? settings.CF_COST_FINDINGS : "0";
  return Object.freeze({ ...settings, ...(cost === undefined ? {} : { CF_COST_FINDINGS: cost }) });
}

/** A console release admits one template and format per route; experiments require a separately published release. */
export function relayAnalysisCallSettings(settings: JobSettings): JobSettings {
  const { CF_FINDING_HEADLINES: _retiredHeadlines, ...current } = settings;
  void _retiredHeadlines;
  return Object.freeze({ ...current,
    CF_AUTO_SPLIT: "0", CF_CI_FILE_PICKING: settings.CF_CI_FILE_PICKING === "0" ? "0" : "1",
    CF_FINDING_QUALITY: "0", CF_FIX_EXPECTED_OUTCOME: "1", CF_MERGED_FINDING_WORDING: "1", CF_UNTRUSTED_CONTENT_CHECK: "1",
    CF_FINDING_BETTER_AS_CODE: "0", CF_FINDING_AUDIENCE: "0", CF_NOT_ACTIVE_GROUP: "0",
    CF_FIX_RULE_REUSE: "1", CF_SOURCE_NOTES_VALID: "0",
    // Relays before 1.1.4 default source notes on; sending the choice keeps them off unless CF_SOURCE_NOTES=1.
    CF_SOURCE_NOTES: current.CF_SOURCE_NOTES === "1" ? "1" : "0",
  });
}

/** A release admits source notes even when individual analyses leave them off. */
export function relayReleaseSettings(settings: JobSettings): JobSettings {
  return Object.freeze({ ...settings, CF_SOURCE_NOTES: "1" });
}

// Local startup and retention checks share this profile; snapshots never fill it implicitly.
export const importerCoverageDefaults = Object.freeze({
  CF_IMPORT_COVERAGE: "1", CF_IMPORT_LAYOUTS: "1", CF_IMPORT_FRAMEWORK_GRAPH: "1", CF_IMPORT_MANIFEST: "1", CF_IMPORT_SCOPED_SCAN: "1",
  CF_IMPORT_AGENT_PAGES: "1", CF_IMPORT_LEXICAL_FACTS: "1", CF_IMPORT_PROMPT_FIELDS: "1", CF_IMPORT_YAML_FLOW_LISTS: "1", CF_DISCOVERY_SKILLS: "1",
  CF_IMPORT_SCOPES: "[]",
});

// A run keeps its supplied switches even if the process environment later changes.
export function readJobSettings(env: JobSettings = process.env): JobSettings {
  return snapshotSettings(env);
}

/** Tool discovery captures selection switches without starting analysis validation. */
export function readSelectionSettings(env: JobSettings = process.env, options: { validate?: boolean } = {}) {
  const localImportResolution = env.CF_LOCAL_IMPORT_RESOLUTION;
  const saved = Object.freeze({ CF_FILE_SCOPE: env.CF_FILE_SCOPE ?? (localImportResolution === "0" ? "0" : "1"), CF_SCOPE_CHOICES: env.CF_SCOPE_CHOICES ?? "1",
    CF_LOCAL_IMPORT_RESOLUTION: localImportResolution, ...(env.CF_MULTI_ENTRY === undefined ? {} : { CF_MULTI_ENTRY: env.CF_MULTI_ENTRY }),
    ...(env.CF_PYTHON_SRC_IMPORTS === undefined ? {} : { CF_PYTHON_SRC_IMPORTS: env.CF_PYTHON_SRC_IMPORTS }) });
  if (options.validate !== false) for (const [name, value] of Object.entries(saved)) {
    if (value !== undefined && value !== "0" && value !== "1") throw new Error(`${name} must be 0 or 1.`);
  }
  return saved;
}

export function readTransportSettings(env: JobSettings = process.env, options: { projectMigration?: boolean } = {}) {
  const migration = options.projectMigration === false ? undefined : env.CF_PROJECT_KEY_MIGRATION?.trim().toLowerCase();
  if (migration !== undefined && migration !== "new" && !z.uuid().safeParse(migration).success) throw new ProjectKeyMigrationError();
  return Object.freeze({ CF_LOCAL_RELAY: env.CF_LOCAL_RELAY, CF_RELAY_DEV: env.CF_RELAY_DEV,
    CF_LATE_RESEND: lateResendEnabled(env) ? "1" : "0",
    ...(migration === undefined ? {} : { CF_PROJECT_KEY_MIGRATION: migration }),
    ...Object.fromEntries(["CF_PROJECT_KEY", "CF_LOCAL_RESULTS_KEEP", "CF_FILES_PREVIEW", "CF_CLI_TRANSPORT_ERRORS", "CF_LOCAL_RESULTS_RETRY", "CF_RELAY_URL", "CF_CONSOLE_URL", "CF_CONSOLE_TOKEN", "CF_RELAY_DEV_TRUST", "CF_RELAY_DEV_BUNDLE", "CF_RELAY_DEV_RELEASE", "CF_RELAY_TLS_CERT"].filter(key => env[key] !== undefined).map(key => [key, env[key]])) }) as
    Readonly<{ CF_FILES_PREVIEW?: string; CF_LOCAL_RELAY?: string; CF_RELAY_DEV?: string; CF_RELAY_URL?: string;
      CF_CONSOLE_URL?: string; CF_CONSOLE_TOKEN?: string; CF_LATE_RESEND?: string; CF_LOCAL_RESULTS_KEEP?: string; CF_LOCAL_RESULTS_RETRY?: string; CF_CLI_TRANSPORT_ERRORS?: string;
      CF_PROJECT_KEY?: string; CF_PROJECT_KEY_MIGRATION?: string;
      CF_RELAY_TLS_CERT?: string; CF_RELAY_DEV_TRUST?: string; CF_RELAY_DEV_BUNDLE?: string; CF_RELAY_DEV_RELEASE?: string }>;
}

export type TransportSettings = Readonly<Partial<ReturnType<typeof readTransportSettings>>>;

export function lateResendEnabled(settings: JobSettings): boolean {
  const value = settings.CF_LATE_RESEND;
  if (value !== undefined && value !== "0" && value !== "1") throw new Error("CF_LATE_RESEND must be 0 or 1.");
  return value !== "0";
}

export function readMcpBackground(value: string | undefined): "0" | "1" {
  const choice = value ?? "1";
  if (choice !== "0" && choice !== "1") throw new Error("CF_MCP_BACKGROUND must be 0 or 1.");
  return choice;
}

export function readSkippedFilesSetting(value: string | undefined): "0" | "1" {
  const choice = value ?? "1";
  if (choice !== "0" && choice !== "1") throw new Error("CF_SKIPPED_FILES must be 0 or 1.");
  return choice;
}

export function readFolderPartsSetting(value: string | undefined): "0" | "1" {
  const choice = value ?? "0";
  if (choice !== "0" && choice !== "1") throw new Error("CF_FOLDER_PARTS must be 0 or 1.");
  return choice;
}

/** Capture only the upload choice when an entry point establishes its execution mode. */
export function captureArchitectureSettings(settings: JobSettings, transport: Pick<TransportSettings, "CF_LOCAL_RELAY">): JobSettings {
  // Explicit source runs save results locally and keep their existing settings shape.
  const architecture = settings.CF_LOCAL_ARCHITECTURE ?? (transport.CF_LOCAL_RELAY === "0" ? undefined : "1");
  if (architecture !== undefined && architecture !== "0" && architecture !== "1") throw new Error("CF_LOCAL_ARCHITECTURE must be 0 or 1.");
  return Object.freeze({ ...settings, ...(architecture === undefined ? {} : { CF_LOCAL_ARCHITECTURE: architecture }) });
}

/** Only creation fills defaults; continuation consumes its saved snapshot unchanged. */
export function newRunSettings(caller?: JobSettings, env: JobSettings = process.env): JobSettings {
  const inherited = Object.fromEntries(["CF_FINDING_NAME_GROUNDING", "CF_DEFINITION_PARTS", "CF_PROPOSAL_FILES", "CF_FOLDER_AGENT_OWNERSHIP"].map(name => {
    const value = caller?.[name] ?? env[name] ?? "1";
    if (value !== "0" && value !== "1") throw new Error(`${name} must be 0 or 1.`);
    return [name, value];
  }));
  const previousLimits = caller?.CF_ANALYSIS_LIMITS_PREVIOUS ?? env.CF_ANALYSIS_LIMITS_PREVIOUS;
  const supplied = snapshotSettings({ ...(caller ?? env), ...inherited,
    ...(previousLimits === undefined ? {} : { CF_ANALYSIS_LIMITS_PREVIOUS: previousLimits }) });
  const relayAnalysis = supplied.CF_RELAY_ANALYSIS ?? (caller === undefined ? undefined : env.CF_RELAY_ANALYSIS);
  const features = Object.fromEntries(["CF_RAISED_READ_LIMITS", "CF_AUTO_SPLIT", "CF_CROSS_FOLDER_AGENTS"].map(name => {
    const value = caller?.[name] ?? env[name] ?? "0";
    if (value !== "0" && value !== "1") throw new Error(`${name} must be 0 or 1.`);
    return [name, value];
  }));
  const scanPriority = caller?.CF_CODE_SCAN_PRIORITY ?? env.CF_CODE_SCAN_PRIORITY ?? "1";
  if (scanPriority !== "0" && scanPriority !== "1") throw new Error("CF_CODE_SCAN_PRIORITY must be 0 or 1.");
  const outside = caller?.CF_IMPORT_OUTSIDE_LOADERS || env.CF_IMPORT_OUTSIDE_LOADERS || "0";
  const skippedFiles = readSkippedFilesSetting(caller?.CF_SKIPPED_FILES ?? env.CF_SKIPPED_FILES);
  const folderParts = caller?.CF_FOLDER_PARTS ?? env.CF_FOLDER_PARTS;
  readFolderPartsSetting(folderParts);
  const partFiles = caller?.CF_PART_FILES;
  const refuseTooLarge = caller?.CF_REFUSE_TOO_LARGE ?? env.CF_REFUSE_TOO_LARGE ?? "1";
  // Inherit operator safety switches when integrations supply only analysis settings.
  const committedOnly = caller?.CF_LOCAL_COMMITTED_ONLY ?? env.CF_LOCAL_COMMITTED_ONLY;
  const batchBlobs = caller?.CF_LOCAL_BATCH_BLOBS ?? env.CF_LOCAL_BATCH_BLOBS;
  const agentHiddenDirs = caller?.CF_AGENT_HIDDEN_DIRS ?? env.CF_AGENT_HIDDEN_DIRS;
  const secretPreflight = caller?.CF_SECRET_PREFLIGHT ?? env.CF_SECRET_PREFLIGHT;
  const secretTestSkip = caller?.CF_SECRET_TEST_SKIP ?? env.CF_SECRET_TEST_SKIP;
  // Older saved settings and replay recordings still contain this inert field.
  const gitignoreOutput = caller?.CF_LOCAL_GITIGNORE_OUTPUT ?? env.CF_LOCAL_GITIGNORE_OUTPUT;
  const chooseAgent = caller?.CF_CHOOSE_AGENT ?? env.CF_CHOOSE_AGENT;
  const completeness = caller?.CF_ANALYSIS_COMPLETENESS ?? env.CF_ANALYSIS_COMPLETENESS;
  const ciFilePicking = caller?.CF_CI_FILE_PICKING ?? env.CF_CI_FILE_PICKING;
  const findingAudience = caller?.CF_FINDING_AUDIENCE ?? env.CF_FINDING_AUDIENCE;
  const mergedWording = caller?.CF_MERGED_FINDING_WORDING ?? env.CF_MERGED_FINDING_WORDING;
  const architecture = caller?.CF_LOCAL_ARCHITECTURE ?? env.CF_LOCAL_ARCHITECTURE;
  const costFindings = caller?.CF_COST_FINDINGS ?? env.CF_COST_FINDINGS;
  const costCurve = caller?.CF_COST_CURVE ?? env.CF_COST_CURVE;
  const requestEstimates = caller?.CF_REQUEST_ESTIMATES ?? env.CF_REQUEST_ESTIMATES ?? "1";
  const frameBudget = caller?.CF_REQUEST_FRAME_BUDGET ?? env.CF_REQUEST_FRAME_BUDGET;
  const fixing = { CF_CHECK_FIX: caller?.CF_CHECK_FIX ?? env.CF_CHECK_FIX ?? "0",
    CF_WHAT_CHANGED: caller?.CF_WHAT_CHANGED ?? env.CF_WHAT_CHANGED ?? "1",
    CF_FINDING_DECLINE: caller?.CF_FINDING_DECLINE ?? env.CF_FINDING_DECLINE ?? "1" };
  const selection = readSelectionSettings({ CF_FILE_SCOPE: caller?.CF_FILE_SCOPE ?? env.CF_FILE_SCOPE,
    CF_SCOPE_CHOICES: caller?.CF_SCOPE_CHOICES ?? env.CF_SCOPE_CHOICES,
    CF_PYTHON_SRC_IMPORTS: caller?.CF_PYTHON_SRC_IMPORTS ?? env.CF_PYTHON_SRC_IMPORTS,
    CF_MULTI_ENTRY: caller?.CF_MULTI_ENTRY ?? env.CF_MULTI_ENTRY,
    CF_LOCAL_IMPORT_RESOLUTION: caller?.CF_LOCAL_IMPORT_RESOLUTION ?? env.CF_LOCAL_IMPORT_RESOLUTION });
  for (const [name, value] of Object.entries({ CF_LOCAL_COMMITTED_ONLY: committedOnly, CF_LOCAL_BATCH_BLOBS: batchBlobs, CF_SECRET_PREFLIGHT: secretPreflight, CF_SECRET_TEST_SKIP: secretTestSkip,
    CF_LOCAL_GITIGNORE_OUTPUT: gitignoreOutput, CF_CHOOSE_AGENT: chooseAgent, CF_CI_FILE_PICKING: ciFilePicking, CF_ANALYSIS_COMPLETENESS: completeness, CF_FINDING_AUDIENCE: findingAudience, CF_MERGED_FINDING_WORDING: mergedWording,
    CF_RELAY_ANALYSIS: relayAnalysis, CF_COST_FINDINGS: costFindings, CF_COST_CURVE: costCurve, CF_REQUEST_ESTIMATES: requestEstimates, CF_REQUEST_FRAME_BUDGET: frameBudget, ...fixing })) {
    if (value !== undefined && value !== "0" && value !== "1") throw new Error(`${name} must be 0 or 1.`);
  }
  const frameworkGraph = caller?.CF_IMPORT_FRAMEWORK_GRAPH ?? env.CF_IMPORT_FRAMEWORK_GRAPH ?? "1";
  if (frameworkGraph !== "0" && frameworkGraph !== "1") throw new Error("CF_IMPORT_FRAMEWORK_GRAPH must be 0 or 1.");
  const coverage = caller?.CF_IMPORT_COVERAGE ?? env.CF_IMPORT_COVERAGE ?? importerCoverageDefaults.CF_IMPORT_COVERAGE;
  if (coverage !== "0" && coverage !== "1") throw new Error("CF_IMPORT_COVERAGE must be 0 or 1.");
  // Disabling coverage must not introduce feature choices into the earlier importer.
  const importer = coverage === "1" ? Object.fromEntries(Object.entries(importerCoverageDefaults).map(([name, value]) =>
    [name, name === "CF_IMPORT_FRAMEWORK_GRAPH" ? frameworkGraph : caller?.[name] || env[name] || value])) : { CF_IMPORT_COVERAGE: coverage };
  return snapshotSettings(captureArchitectureSettings({ ...supplied, ...importer, ...features, CF_CODE_SCAN_PRIORITY: scanPriority, CF_IMPORT_OUTSIDE_LOADERS: outside, CF_REFUSE_TOO_LARGE: refuseTooLarge, CF_SKIPPED_FILES: skippedFiles, CF_REQUEST_ESTIMATES: requestEstimates,
    ...(relayAnalysis === undefined ? {} : { CF_RELAY_ANALYSIS: relayAnalysis }),
    ...(architecture === undefined ? {} : { CF_LOCAL_ARCHITECTURE: architecture }),
    ...(committedOnly === undefined ? {} : { CF_LOCAL_COMMITTED_ONLY: committedOnly }),
    ...(batchBlobs === undefined ? {} : { CF_LOCAL_BATCH_BLOBS: batchBlobs }),
    ...(agentHiddenDirs === undefined ? {} : { CF_AGENT_HIDDEN_DIRS: agentHiddenDirs }),
    ...(secretPreflight === undefined ? {} : { CF_SECRET_PREFLIGHT: secretPreflight }),
    ...(secretTestSkip === undefined ? {} : { CF_SECRET_TEST_SKIP: secretTestSkip }),
    ...(gitignoreOutput === undefined ? {} : { CF_LOCAL_GITIGNORE_OUTPUT: gitignoreOutput }),
    ...(chooseAgent === undefined ? {} : { CF_CHOOSE_AGENT: chooseAgent }),
    ...(completeness === undefined ? {} : { CF_ANALYSIS_COMPLETENESS: completeness }),
    ...(ciFilePicking === undefined ? {} : { CF_CI_FILE_PICKING: ciFilePicking }),
    ...(findingAudience === undefined ? {} : { CF_FINDING_AUDIENCE: findingAudience }),
    ...(mergedWording === undefined ? {} : { CF_MERGED_FINDING_WORDING: mergedWording }),
    ...(costFindings === undefined ? {} : { CF_COST_FINDINGS: costFindings }),
    ...(costCurve === undefined ? {} : { CF_COST_CURVE: costCurve }),
    ...(folderParts === undefined ? {} : { CF_FOLDER_PARTS: folderParts }),
    ...(frameBudget === undefined ? {} : { CF_REQUEST_FRAME_BUDGET: frameBudget }),
    CF_PART_FILES: partFiles,
    ...selection, ...fixing }, env));
}

/** The installed command selects the relay; source-only switches remain on the development runner. */
export function readCliSettings(env: JobSettings = process.env, emailSignIn?: boolean) {
  return Object.freeze({ settings: newRunSettings(undefined, env), transport: readTransportSettings(env, { projectMigration: false }),
    baseUrl: env.COUNTERFACT_URL ?? env.CF_CONSOLE_URL, emailSignIn: emailSignIn ?? readEmailSignIn(env),
    mcpBackground: env.CF_MCP_BACKGROUND, signInVersionCheck: env.CF_CLI_SIGN_IN_VERSION_CHECK !== "0" });
}
export type CliSettings = ReturnType<typeof readCliSettings>;

export function readEmailSignIn(env: JobSettings = process.env): boolean {
  return env.CF_EMAIL_SIGN_IN !== "0";
}

export function fileScopeRequested(settings: JobSettings): boolean {
  return settings.CF_FILE_SCOPE === "1";
}

/** Requested file mode enters selection so unavailable mode is refused before reading paths. */
export function selectionModeEnabled(settings: JobSettings): boolean {
  return fileScopeRequested(settings);
}
