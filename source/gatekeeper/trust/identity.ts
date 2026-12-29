import { cloudDestination } from "./cloud-destination.ts";

// These identities stay fixed when another release is staged.
export const oldRelayIdentity = Object.freeze({
  project: cloudDestination.project, projectNumber: "5721131928",
  region: cloudDestination.region, zone: "us-central1-a",
  vm: "relay-vm", stagingVm: "relay-staging-vm", runtime: "relay-runtime",
  pool: "relay-pool", provider: "relay-provider", ring: "relay-ring",
  bundleKey: "relay-bundle", modelKey: "relay-model",
});

export const productionSubject = `https://www.googleapis.com/compute/v1/projects/${oldRelayIdentity.project}` +
  `/zones/${oldRelayIdentity.zone}/instances/${oldRelayIdentity.vm}`;

export const stagingSubject = `https://www.googleapis.com/compute/v1/projects/${oldRelayIdentity.project}` +
  `/zones/${oldRelayIdentity.zone}/instances/${oldRelayIdentity.stagingVm}`;

export const relaySubjects = Object.freeze({ production: productionSubject, staging: stagingSubject });
