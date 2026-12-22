# Relay 1.1.2 verification

The analysis algorithm ships sealed. The public source includes the relay
runtime, attestation verifier, native confinement code, and image build owners.
The encrypted bundle, engine, and model credential are published in this release
directory. Reproduction needs their ciphertext only.

## Release identities

| Item | Value |
| --- | --- |
| Proposed public source tag | `v1.1.2` (not created by this preparation) |
| Upstream runtime source commit | `5080e43edf4d9536590f41cd8476725a593a0ec6` |
| Relay version | `relay-1.1.2` |
| Image digest, D | `sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2` |
| Image repository | `us-central1-docker.pkg.dev/hosted-web-504419/relay/runtime` |
| Signed bundle version | `2026-12-20.1` |
| Sealed bundle file SHA-256 | `88a4282481fb6237735828bb6b28f558f08fdf6b30ece9d0819161d0d7cd41e7` |
| Engine logic commit | `7a06c3360708407633c34db47017dcdc901b5412` |
| Original build context SHA-256 | `18491aed0c7190d8a9f0291b86c6591184955a198d2eb059fc9b07852723769a` |

This is the release mapping for 1.1.2. Existing mappings remain in
[1.1.0](../v1.1.0/TRUST.md) and [1.1.1](../v1.1.1/TRUST.md).
The supplied release history records production replacement on December 20,
2026 at 22:17 UTC. The retained publication record reports two equal images at D.
See [REPORT.md](../../REPORT.md) for this preparation's independent local result.
A source tag, public commit for this update, and immutable metadata URL remain
publication steps; no such identity is invented here.

The client policy, [production.json](production.json), is copied byte for byte from the retained
singleton trust file. It admits only D and the production subject. It admits no
previous image and makes no claim to match a currently published CLI version.
The [customer verifier](customer-verify.mjs) comes from the Step 4 public export, with the staging-hostname redaction described in [INPUTS.md](INPUTS.md).

## Required attestation

Authenticate Google's certificate chain and signature, audience, nonces,
validity times, and connection binding before accepting claims.

| Authenticated claim or trust constraint | Required value |
| --- | --- |
| Issuer | `https://confidentialcomputing.googleapis.com` |
| Hardware, `hwmodel` | Intel TDX, `GCP_INTEL_TDX` |
| Software, `swname` | `CONFIDENTIAL_SPACE` |
| Software version, `swversion` | Exactly `["261200"]` |
| Support attributes | `STABLE` and `USABLE` required; `LATEST` optional; no duplicates or other values |
| Secure Boot, `secboot` | `true` |
| Debug state, `dbgstat` | `disabled-since-boot` |
| OEM, `oemid` | `11129` |
| Memory monitoring | `false` |
| Container image, `submods.container.image_digest` | D |
| Runtime service account | `relay-runtime@hosted-web-504419.iam.gserviceaccount.com` |
| Image signer, DER SPKI SHA-256 | `47caa7c1d5184e83548e604e4d74e20ffa3d4682031abfe826267a96e15f7fda` |
| Production subject | `https://www.googleapis.com/compute/v1/projects/hosted-web-504419/zones/us-central1-a/instances/relay-vm` |
| Channel audience | `https://relay.counterfactlabs.com` |
| Health audience | `counterfact-relay-health` |

The build config selects `engineMountOnly: true` and the published cgroup resource
policy. This page does not infer fresh production measurements from build pins
or publish an invented PCR, MRTD, or RTMR measurement table.

## Image reproduction and endpoint verification

Follow [REPRODUCE.md](../../REPRODUCE.md) for clean runtime checks and the full-image
command, including the required local path provisioning and exact compiler.
The public snapshot has an explicit source hostname redaction and cannot reproduce
D without restoring the original files. The successful local receipt uses those
original bytes. The pins are in [reproduction.json](../../reproduction.json); [INPUTS.md](INPUTS.md)
lists their retained sources and remaining public input gaps.

Follow [VERIFY.md](../../VERIFY.md) for the customer verifier command. Use this
page and `production.json` from the same authenticated immutable metadata commit
after publication. The expected digest and required rollback argument are both D
for this singleton policy. Fresh connection-bound attestation remains necessary
to identify the running endpoint; a decoded token or local image rebuild does
not authenticate it. This preparation makes no live endpoint or cloud calls.
