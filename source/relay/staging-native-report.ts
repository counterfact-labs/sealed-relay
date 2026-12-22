import { createHash } from "node:crypto";
import { z } from "zod";
import { engineResourcePolicySchema, engineResourcePolicyBytes } from "./engine-resources";
import requiredAttacks from "./native/engine-probe-attacks.json";
import { stagingNativeReportPayload } from "../contract/staging-carrier-payload";

export { STAGING_NATIVE_REPORT_MAX_BYTES } from "../contract/staging-carrier-payload";
export const STAGING_NATIVE_ACCEPTANCE_MAX_MS = 300000;
export type StagingNativeAcceptance = Readonly<{ reportJson: string; sha256: string }>;
const unsigned = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive = unsigned.positive();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identity = z.object({ id: positive.max(0x7fffffff), pid: positive.max(0x7fffffff), slot: unsigned.max(31) }).strict();
export const stagingNativeSnapshot = z.object({ version: z.literal(1), slot: unsigned.max(31), id: unsigned.max(0x7fffffff),
  pid: unsigned.max(0x7fffffff), oomKill: unsigned, currentBytes: unsigned, members: unsigned.max(0x7fffffff),
  lastId: unsigned.max(0x7fffffff), lastPid: unsigned.max(0x7fffffff), waitStatus: unsigned.max(65535) }).strict();
const attempt = z.tuple([z.string(), z.number().int(), unsigned]);
export const stagingNativeProbes = z.object({ uid: unsigned, gid: unsigned, groups: z.array(unsigned).max(32),
  dumpable: unsigned, noNewPrivs: unsigned, seccomp: unsigned, descriptorLimit: positive.max(1048576), descriptorScanned: positive.max(1048576),
  descriptors: z.array(z.tuple([unsigned, z.enum(["null", "unix", "pipe", "other", "file", "directory", "device"])] )).max(64),
  paths: z.array(attempt).length(4), attacks: z.array(attempt).length(requiredAttacks.length) }).strict();
const cycle = z.object({ kind: z.enum(["arraybuffer", "native", "memfd"]), child: identity,
  before: stagingNativeSnapshot, after: stagingNativeSnapshot, replacement: identity, replacementSample: stagingNativeSnapshot,
  siblingReply: positive, loaderReply: positive }).strict();
const schema = z.object({ version: z.literal(1), suite: z.literal("staging-native-v1"), policy: engineResourcePolicySchema,
  policySha256: hash, durationMs: unsigned.max(STAGING_NATIVE_ACCEPTANCE_MAX_MS), probes: stagingNativeProbes, sibling: identity,
  cycles: z.array(cycle).length(6), finalPolicySha256: hash }).strict();
export type StagingNativeReport = z.infer<typeof schema>;
const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const refused = () => new Error("Native staging acceptance refused");

/** Judge raw measurements only. Their authenticity and current boot come from the Google carrier owner. */
export function parseStagingNativeReport(value: StagingNativeAcceptance, expectedPolicySha256?: string): StagingNativeReport {
  try {
    const pair = stagingNativeReportPayload.parse(value);
    if (sha256(pair.reportJson) !== pair.sha256) throw refused();
    const r = schema.parse(JSON.parse(pair.reportJson));
    if (r.policy.slots < 2 || r.sibling.slot >= r.policy.slots || r.policySha256 !== sha256(engineResourcePolicyBytes(r.policy)) || r.finalPolicySha256 !== r.policySha256 ||
      expectedPolicySha256 !== undefined && expectedPolicySha256 !== r.policySha256) throw refused();
    const p = r.probes;
    if (p.uid !== 65533 || p.gid !== 65533 || p.groups.length || p.dumpable !== 0 || p.noNewPrivs !== 1 || p.seccomp !== 2 ||
      p.descriptorScanned !== p.descriptorLimit) throw refused();
    const fds = new Set<number>();
    for (const [fd, kind] of p.descriptors) {
      if (fd >= p.descriptorLimit || fds.has(fd) || (fd < 3 ? kind !== "null" : fd === 3 ? kind !== "unix" : !["pipe", "other"].includes(kind))) throw refused();
      fds.add(fd);
    }
    if ([0, 1, 2, 3].some(fd => !fds.has(fd))) throw refused();
    const paths = ["/proc/self/status", "/run/container_launcher/teeserver.sock", "/app", "/sys/fs/cgroup"];
    if (p.paths.some(([name, result, error], index) => name !== paths[index] || result !== -1 || ![1, 2, 13].includes(error))) throw refused();
    const names = p.attacks.map(([name]) => name).sort();
    if (JSON.stringify(names) !== JSON.stringify([...requiredAttacks].sort()) || p.attacks.some(([name, result, error]) =>
      result !== -1 || !(name === "loaderMemoryFile" ? [1, 2, 13] : [1]).includes(error))) throw refused();
    const ids = new Set([r.sibling.id]), pids = new Set([r.sibling.pid]);
    let priorOom: number | undefined;
    for (const [index, c] of r.cycles.entries()) {
      if (c.kind !== ["arraybuffer", "native", "memfd"][index % 3] || c.siblingReply !== index + 1 || c.loaderReply !== index + 1 ||
        c.child.slot !== r.cycles[0].child.slot || c.child.slot === r.sibling.slot || c.child.slot >= r.policy.slots || c.replacement.slot !== c.child.slot ||
        c.replacement.id <= c.child.id || c.before.slot !== c.child.slot || c.after.slot !== c.child.slot || c.replacementSample.slot !== c.child.slot ||
        c.before.id !== c.child.id || c.before.pid !== c.child.pid || c.before.members !== 1 || !c.before.currentBytes ||
        c.after.id !== 0 || c.after.pid !== 0 || c.after.members !== 0 || c.after.lastId !== c.child.id || c.after.lastPid !== c.child.pid ||
        c.after.waitStatus !== 9 || c.after.oomKill <= c.before.oomKill || priorOom !== undefined && c.before.oomKill !== priorOom ||
        c.replacementSample.id !== c.replacement.id || c.replacementSample.pid !== c.replacement.pid || c.replacementSample.members !== 1 ||
        c.replacementSample.oomKill !== c.after.oomKill || !c.replacementSample.currentBytes) throw refused();
      for (const child of [c.child, c.replacement]) { if (ids.has(child.id) || pids.has(child.pid)) throw refused(); ids.add(child.id); pids.add(child.pid); }
      priorOom = c.after.oomKill;
    }
    return r;
  } catch { throw refused(); }
}

export function completeStagingNativeReport(report: StagingNativeReport): StagingNativeAcceptance {
  const reportJson = JSON.stringify(report), result = Object.freeze({ reportJson, sha256: sha256(reportJson) });
  parseStagingNativeReport(result);
  return result;
}
