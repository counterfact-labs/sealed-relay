const hostImage = (version: string) => ({
  confidentialImage: `projects/confidential-space-images/global/images/confidential-space-${version}`,
  softwareVersions: Object.freeze([version]),
});

// Hardware and host versions are chosen only here; archived SEV rollback keeps its original deployment.
const target = Object.freeze({ hwmodel: "GCP_INTEL_TDX", computeType: "TDX", machine: "c3-standard-4",
  ...hostImage("261200") } as const);
// Keep the archived TDX host readable; it cannot authorize new deployment or admission.
const previousTarget = Object.freeze({ ...target, ...hostImage("260800") });
const rollback = Object.freeze({ hwmodel: "GCP_AMD_SEV", computeType: "SEV", machine: "n2d-standard-2",
  ...hostImage("260800") } as const);
export const hardwareProfiles = ["target", "previous-target", "rollback"] as const;
export type HardwareProfile = typeof hardwareProfiles[number];
export const hardwareModels = [target.hwmodel, rollback.hwmodel] as const;

export function confidentialHardware(profile: HardwareProfile = "rollback") {
  if (profile === "target") return target;
  if (profile === "previous-target") return previousTarget;
  if (profile === "rollback") return rollback;
  throw new Error("Invalid confidential hardware policy");
}

export function isApprovedHardware(model: string, approved: readonly string[]): boolean {
  return approved.length === 1 && hardwareModels.some(value => value === model) && approved[0] === model;
}

// Publication callers must authenticate the reviewed release; builds always use the current target.
export function requireSealedRootHardware(config: { hardwareProfile?: HardwareProfile; confidentialImage: string },
  policy?: { hardwareModels: readonly string[]; softwareVersions: readonly string[] }, scope: "build" | "publication" = "build") {
  // Archived configurations remain readable; only the current target can authorize new work.
  void scope;
  const hardware = config.hardwareProfile === "target" && config.confidentialImage === target.confidentialImage ? target : undefined;
  if (!hardware || policy && (!isApprovedHardware(hardware.hwmodel, policy.hardwareModels) ||
    policy.softwareVersions.length !== hardware.softwareVersions.length ||
    policy.softwareVersions.some((version, index) => version !== hardware.softwareVersions[index])))
    throw new Error("Sealed root requires reviewed target hardware and host image with matching software version");
  return hardware;
}

/** Historical profile parsing is separate from permission to deploy or grant admission. */
export function requireCurrentDeploymentHardware(config: { hardwareProfile?: HardwareProfile; confidentialImage: string }) {
  return requireSealedRootHardware(config);
}
