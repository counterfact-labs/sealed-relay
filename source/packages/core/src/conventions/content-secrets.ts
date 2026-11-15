import type { JobSettings } from "../settings";

const PLACEHOLDER = /example|placeholder|your[-_]?api[-_]?key|replace[-_]?me|redacted|changeme|dummy/i;
const PREFIXED = /(?<![\w-])(?:sk-ant-(?:api\d{2}-)?([\w-]{32,})|sk-(?:proj-|svcacct-)([\w-]{32,})|sk-([A-Za-z0-9]{48})|(?:AKIA|ASIA)([A-Z0-9]{16})|gh[poru]_([A-Za-z0-9]{36,})|ghs_([A-Za-z0-9._-]{36,})|github_pat_([A-Za-z0-9]{22}_[A-Za-z0-9]{59})|xox[baprs]-([A-Za-z0-9-]{24,})|AIza([A-Za-z0-9_-]{35})|[sr]k_live_([A-Za-z0-9]{24,}))(?![\w-])/g;
const AWS_SECRET = /\b(?:aws_secret_access_key|secretAccessKey)["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/gi;
const ASSIGNMENT = /(?<![\w$-])([A-Za-z_$][\w$-]*)["']?\s*[:=]\s*(["'])([^"'\\\r\n]{20,})\2/g;
// Restrict unquoted values to opaque token characters, avoiding expressions such as process.env.TOKEN.
const ENV_ASSIGNMENT = /^[\t ]*([A-Z_][A-Z0-9_]*)[\t ]*=[\t ]*([A-Za-z0-9_+/=!:~@$%&*?^-]{20,})[\t ]*\r?$/gm;
const SLACK_WEBHOOK = /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/([A-Za-z0-9]{24,})(?![\w/-])/g;
const JWT = /(?<![\w.-])([A-Za-z0-9_-]{8,})\.([A-Za-z0-9_-]{8,})\.([A-Za-z0-9_-]{32,})(?![\w.-])/g;
const PRIVATE_KEY = /-----BEGIN (?:(?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----[\t ]*\r?\n(?:(?:Version|Comment|Proc-Type|DEK-Info):[^\r\n]*\r?\n|[\t ]*\r?\n)*[\t ]*[A-Za-z0-9+/]{32,}={0,2}[\t ]*(?:\r?\n|$)/;

function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    bits -= probability * Math.log2(probability);
  }
  return bits;
}

function plausible(value: string, minimumEntropy: number): boolean {
  return !PLACEHOLDER.test(value) && entropy(value) >= minimumEntropy;
}

function secretAssignmentName(name: string, environment = false): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  // Pagination tokens and field names describe navigation or metadata, not credentials.
  if (/(?:^|[_-])(?:page|pagination|cursor|continuation|csrf)[_-]?token(?:[_-]?name)?$/i.test(words)) return false;
  if (environment) return /(?:PASSWORD|SECRET|TOKEN|KEY)$/.test(name);
  return /(?:^|[_-])(?:password|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)$/i.test(words);
}

function secretAssignmentValue(value: string): boolean {
  // Stored password hashes are not credentials. Stripe sk_test_ keys are test keys and stay readable.
  if (/^(?:\$2[aby]\$|\$argon2(?:id|i|d)\$|sk_test_)/.test(value)) return false;
  // Hex encodings carry at most four bits per character, so use their own conservative floor.
  const minimumEntropy = /^[a-f0-9]{32,}$/i.test(value) ? 3.5 : 4;
  return !/\s|\$\{|[<>]/.test(value) && plausible(value, minimumEntropy);
}

function jsonObject(segment: string): Record<string, unknown> | null {
  const bytes = Buffer.from(segment, "base64url");
  if (bytes.toString("base64url") !== segment) return null;
  const value: unknown = JSON.parse(bytes.toString("utf8"));
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

// Shape checks cannot authenticate a JWT; they distinguish signed-looking tokens from examples and prose.
function signedJwt(headerText: string, payloadText: string, signature: string): boolean {
  if (headerText.length > 4096 || payloadText.length > 65_536 || signature.length > 2048) return false;
  try {
    const header = jsonObject(headerText), payload = jsonObject(payloadText);
    if (!header || !payload || typeof header.alg !== "string") return false;
    const sizes: Record<string, readonly number[]> = {
      HS256: [32], HS384: [48], HS512: [64],
      RS256: [256, 384, 512], RS384: [256, 384, 512], RS512: [256, 384, 512],
      PS256: [256, 384, 512], PS384: [256, 384, 512], PS512: [256, 384, 512],
      ES256: [64], ES384: [96], ES512: [132], EdDSA: [64],
    };
    const bytes = Buffer.from(signature, "base64url");
    const claims = Object.keys(payload).length > 0 &&
      ["iss", "sub", "jti"].every(key => payload[key] === undefined || typeof payload[key] === "string") &&
      ["exp", "iat", "nbf"].every(key => payload[key] === undefined || typeof payload[key] === "number" && Number.isFinite(payload[key])) &&
      (payload.aud === undefined || typeof payload.aud === "string" || Array.isArray(payload.aud) && payload.aud.every(value => typeof value === "string"));
    return claims && !!sizes[header.alg]?.includes(bytes.length) && bytes.toString("base64url") === signature && plausible(signature, 3.5);
  } catch { return false; }
}

/** Only a refusal code leaves this module, never matched text or decoded credentials. */
export function contentSecretRefusal(settings: JobSettings, text?: string): "secret-content" | undefined {
  if (!contentSecretScanEnabled(settings) || text === undefined) return undefined;
  // JSON and source literals can store the same key body with escaped line breaks.
  if (PRIVATE_KEY.test(text) || text.includes("\\n") && PRIVATE_KEY.test(text.replace(/\\r\\n|\\n/g, "\n"))) return "secret-content";
  for (const match of text.matchAll(PREFIXED)) {
    const value = match.slice(1).find(value => value !== undefined)!;
    if (plausible(value, 3)) return "secret-content";
  }
  for (const match of text.matchAll(AWS_SECRET)) if (plausible(match[1], 4)) return "secret-content";
  for (const match of text.matchAll(SLACK_WEBHOOK)) if (plausible(match[1], 3)) return "secret-content";
  for (const match of text.matchAll(ASSIGNMENT)) {
    const name = match[1], value = match[3];
    if (secretAssignmentName(name) && secretAssignmentValue(value)) return "secret-content";
  }
  for (const match of text.matchAll(ENV_ASSIGNMENT)) {
    if (secretAssignmentName(match[1], true) && secretAssignmentValue(match[2])) return "secret-content";
  }
  for (const match of text.matchAll(JWT)) if (signedJwt(match[1], match[2], match[3])) return "secret-content";
  return undefined;
}

export function contentSecretScanEnabled(settings: JobSettings): boolean {
  return settings.CF_SECRET_SCAN !== "0";
}

export function contentSecretWarning(path: string): string {
  return `Skipped ${path}: contains what looks like an API key, password, token or private key.`;
}
