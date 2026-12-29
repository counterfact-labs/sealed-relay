// Deployment targets and certificate publication use these schema-free names.
export const STAGING_RELAY_HOSTNAME = "relay-staging.counterfactlabs.com";
// These are allowed release targets; each image publishes only its selected target.
export const REVIEWED_RELAY_HOSTNAMES = Object.freeze({
  primary: "relay.counterfactlabs.com", secondary: "relay-113.counterfactlabs.com", test: "relay-test.counterfactlabs.com",
});
