import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { lstatSync, readFileSync, realpathSync } from "node:fs";

export const CLOUD_REFUSAL_MESSAGE = "Cloud operation refused: review inputs.";

export const hashBytes = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function regularFile(path: string): Promise<Buffer> {
  if (!(await lstat(path)).isFile()) throw new Error("Expected a regular input file");
  return readFile(path);
}

export async function existingFile(path: string): Promise<Buffer | undefined> {
  try { return await regularFile(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}

// Source admission uses this reviewed Linux toolchain, independent of the caller's PATH.
// A toolchain update requires a new pin and qualification of the source checks.
const gitPath = "/usr/bin/git";
const gitSha256 = "eb54b535467e0975c1284d4c4d08eea779aeb248a5d34b02e2ee171382e22201";
// An empty PATH searches the working directory; a non-directory path cannot resolve a helper.
const gitEnvironment = { PATH: "/dev/null", HOME: "/dev/null", GIT_EXEC_PATH: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1",
  GIT_TERMINAL_PROMPT: "0", GIT_PROTOCOL_FROM_USER: "0", GIT_ATTR_NOSYSTEM: "1" };
const gitSettings: Record<string, string> = { "core.fsmonitor": "false", "core.hookspath": "/dev/null",
  "protocol.allow": "never", "submodule.recurse": "false", "diff.ignoresubmodules": "all",
  "status.submodulesummary": "false", "log.showsignature": "false" };
const gitPolicy = ["--no-pager", ...Object.entries(gitSettings).flatMap(([key, value]) => ["-c", `${key}=${value}`])];

function gitCommand(args: string[], cwd?: string): Buffer {
  const execute = (arguments_: string[]) => {
    // Check on every dispatch, including the configuration read and paid-boundary rechecks.
    if (realpathSync(gitPath) !== gitPath || !lstatSync(gitPath).isFile() || hashBytes(readFileSync(gitPath)) !== gitSha256) throw new Error();
    return execFileSync(gitPath, [...gitPolicy, ...arguments_], { cwd, env: gitEnvironment,
      stdio: ["ignore", "pipe", "pipe"], maxBuffer: 512 * 1024 * 1024 });
  };
  if (args.length === 1 && args[0] === "--version") return execute(args);
  let index = 0;
  while (index < args.length && args[index].startsWith("-")) {
    if (args[index] === "-C" && args[index + 1]) index += 2;
    else if (["--no-replace-objects", "--no-optional-locks"].includes(args[index])) index++;
    else throw new Error();
  }
  if (!["rev-parse", "status", "ls-files", "ls-tree", "show", "archive", "cat-file", "diff", "diff-tree", "merge-base"].includes(args[index])) throw new Error();
  if (args.slice(index + 1).some(arg => arg === "--show-signature" || arg.includes("%G"))) throw new Error();
  // Builtin config inspection never follows external includes or executes helpers.
  // Only data settings are supported; unknown settings refuse rather than introducing
  // another executable selector through filters, signatures, archives or merge drivers.
  const configuration = execute([...args.slice(0, index), "config", "--no-includes", "--null", "--list"]);
  for (const entry of configuration.toString().split("\0").filter(Boolean)) {
    const newline = entry.indexOf("\n"), key = (newline < 0 ? entry : entry.slice(0, newline)).toLowerCase();
    const value = newline < 0 ? "" : entry.slice(newline + 1);
    if (Object.hasOwn(gitSettings, key) ? value !== gitSettings[key] :
      !/^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks)|user\.(?:name|email)|remote\..+\.(?:url|fetch)|branch\..+\.(?:remote|merge)|extensions\.(?:objectformat|refstorage|worktreeconfig)|init\.defaultbranch)$/.test(key)) throw new Error();
  }
  return execute(args);
}

export function command(program: string, args: string[], cwd?: string): Buffer {
  try {
    if (program === "git" || program === gitPath) return gitCommand(args, cwd);
    return execFileSync(program, args, { cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 512 * 1024 * 1024,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: process.env.DOCKER_CONFIG,
        ...(program === "gh" ? { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN,
          GH_CONFIG_DIR: process.env.GH_CONFIG_DIR, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME } : {}) } });
  } catch {
    // Provider and tool errors can echo credentials or private input. Keep them off the terminal.
    throw new Error("External command failed");
  }
}

export { pacificTime } from "../../contract/pacific-time";
