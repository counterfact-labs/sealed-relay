import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("./native-compiler.py", import.meta.url));
test("compiler checker hashes relative names, file modes and bytes, and refuses mismatched pins", async () => {
  const folder = await mkdtemp(join(tmpdir(), "relay-compiler-hash-"));
  try {
    await mkdir(join(folder, "bin"));
    await writeFile(join(folder, "bin/gcc"), "hello");
    await chmod(join(folder, "bin/gcc"), 0o755);
    const result = spawnSync("python3", [tool, "check", folder], { encoding: "utf8" });
    assert.equal(result.status, 1);
    const actual = JSON.parse(result.stdout);
    const gcc = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    const tree = createHash("sha256").update(`d\0bin\0f\0bin/gcc\0${493}\0${gcc}\0`).digest("hex");
    assert.deepEqual(actual, { compilerSha256: gcc, sysrootSha256: tree });
    assert.match(result.stderr, /release pins differ/i);
    await chmod(join(folder, "bin/gcc"), 0o644);
    const changed = spawnSync("python3", [tool, "check", folder], { encoding: "utf8" });
    assert.notEqual(JSON.parse(changed.stdout).sysrootSha256, tree);
    await symlink(join(folder, "bin/gcc"), join(folder, "link"));
    const linked = spawnSync("python3", [tool, "check", folder], { encoding: "utf8" });
    assert.equal(linked.status, 1);
    assert.match(linked.stderr, /regular files and directories/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
