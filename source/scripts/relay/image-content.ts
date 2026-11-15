import { readdir, readFile } from "node:fs/promises";
import { privateEngineInput } from "./runtime-policy";
import { join, relative } from "node:path";
import { classifyArtifactPath, downloadArchive } from "./archive";

export function scanCredentials(bytes: Uint8Array): void {
  const text = Buffer.from(bytes).toString("utf8");
  if (/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bsk-ant-[A-Za-z0-9_-]+|\bnpm_[A-Za-z0-9]{20,}|\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}|\baws_(?:secret_access_key|session_token)\s*=\s*\S+|"(?:private_key|client_secret)"\s*:\s*"[^"\s]+/i.test(text)) {
    throw new Error("Private material in artifact");
  }
}

export function scanSourceMaps(bytes: Uint8Array): void {
  if (/(?:[#@]\s*(?:sourceURL\s*=|sourceMappingURL\s*=\s*data:)|["']sourcesContent["']\s*:)/.test(Buffer.from(bytes).toString("utf8"))) {
    throw new Error("Source map in artifact");
  }
}

function standaloneSourceMap(text: string): boolean {
  if (!text.trimStart().startsWith("{")) return false;
  try {
    const map = JSON.parse(text);
    // Public dependency maps keep their existing CLI policy. Container metadata cannot use that exception.
    const fields = ["version", "sources", "sourcesContent", "names", "mappings", "file", "sourceRoot", "ignoreList", "x_google_ignoreList"];
    return map?.version === 3 && Array.isArray(map.sources) && Object.keys(map).every(key => fields.includes(key));
  } catch { return false; }
}

function scanForbiddenInstructions(text: string, forbidden: readonly string[]): void {
  for (const value of forbidden) {
    if (text.includes(value) || text.includes(JSON.stringify(value).slice(1, -1))) throw new Error("Plaintext instructions in image");
  }
}

export function scanPrivateContentBytes(bytes: Uint8Array, forbidden: readonly string[]): void {
  scanCredentials(bytes);
  scanForbiddenInstructions(Buffer.from(bytes).toString("utf8"), forbidden);
}

// OCI inspection owns layer paths and base-image exceptions; downloads also need archive classification.
export function scanContentBytes(bytes: Uint8Array, forbidden: readonly string[]): void {
  scanCredentials(bytes);
  const text = Buffer.from(bytes).toString("utf8");
  if (!standaloneSourceMap(text)) scanSourceMaps(bytes);
  scanForbiddenInstructions(text, forbidden);
}

export function scanBytes(bytes: Uint8Array, forbidden: readonly string[]): void {
  function inspect(bytes: Uint8Array, depth: number): void {
    if (depth > 4) throw new Error("Download archive nesting limit");
    scanContentBytes(bytes, forbidden);
    const archive = downloadArchive(Buffer.from(bytes));
    if (!archive) return;
    // PAX comments, headers and padding are downloadable bytes too.
    scanContentBytes(archive.bytes, forbidden);
    scanSourceMaps(archive.bytes);
    for (const entry of archive.entries) {
      if (classifyArtifactPath(entry.name) !== "public" || entry.link && classifyArtifactPath(entry.link) !== "public") {
        throw new Error("Private artifact in public output");
      }
      if (entry.type === "0") inspect(entry.bytes, depth + 1);
    }
  }
  inspect(bytes, 0);
}

export async function instructionCorpus(source: string): Promise<string[]> {
  const strings: string[] = [];
  async function visit(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = join(path, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Instruction symlinks are not supported");
      if (entry.isDirectory()) await visit(name);
      else strings.push(await readFile(name, "utf8"));
    }
  }
  await visit(join(source, "packages/core/instructions/templates"));
  const descriptions = JSON.parse(await readFile(join(source, "packages/core/instructions/descriptions.json"), "utf8"));
  const values = (value: unknown): void => {
    if (typeof value === "string") strings.push(value);
    else if (value && typeof value === "object") Object.values(value).forEach(values);
  };
  values(descriptions);
  if (!strings.length) throw new Error("Missing instruction corpus");
  return [...new Set(strings.flatMap(text => text.split(/\r?\n/).flatMap(line => {
    const trimmed = line.trim();
    if (trimmed.length < 32) return [];
    return Array.from({ length: Math.max(1, Math.ceil(trimmed.length / 64)) }, (_, i) => trimmed.slice(i * 64, i * 64 + 64))
      .filter(value => value.length >= 32);
  })))];
}

/** These canaries stay in release-tool memory, never in a context, receipt or log. */
export async function privateProgramCorpus(source: string): Promise<string[]> {
  const canaries = new Set<string>();
  async function visit(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const entry of entries) {
      const path = join(directory, entry.name), name = relative(source, path).split("\\").join("/");
      if (entry.isSymbolicLink()) throw new Error("Private source symlink refused");
      if (entry.isDirectory()) await visit(path);
      else if (privateEngineInput(name) && /\.ts$/.test(name) && !/\.test(?:-helpers)?\.|(?:^|\/)__|test-support/.test(name)) {
        canaries.add(`// ${name}`);
        const text = await readFile(path, "utf8");
        // Long declaration names survive ordinary bundling and avoid common public helper names.
        for (const match of text.matchAll(/\bfunction\s+([a-zA-Z_$][\w$]{23,})\s*\(/g)) canaries.add(`function ${match[1]}(`);
      }
    }
  }
  await visit(join(source, "packages/core/src"));
  return [...canaries];
}
