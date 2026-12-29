# Relay 1.1.7 verification

The analysis algorithm ships sealed. The public source includes the relay
runtime, attestation verifier, native confinement code, and image build owners.
The encrypted bundle, engine, and model credential are published in this release
directory. Reproduction needs their ciphertext only.

## Release identities

| Item | Value |
| --- | --- |
| Proposed public source tag | `v1.1.7` (not created by this preparation) |
| Upstream runtime source commit | `d6d2116794f793b870bbf2d9fcf105e8743bebe0` |
| Relay core | `0.9.2` |
| Relay version | `relay-1.1.7` |
| Image digest, D | `sha256:a7599dbe0f04efc5eb1571d2ffde88cd64053a6a14e8d39077a733c656b22fed` |
| Image repository | `us-central1-docker.pkg.dev/hosted-web-504419/relay/runtime` |
| Signed bundle version | `2026-12-28.1` |
| Sealed bundle file SHA-256 | `e9a84932acfa7bb1ddbca92f0b8a323a4f09bf612749f6e3603b7beee98919e7` |
| Engine logic commit | `b70e63280debae0659344551afce1be3f634700b` |
| Build context SHA-256 | `58dae6a34d4c4ff5442bc8aefd3c53c0b6c85445346179f389f210d2772a4528` |

This is the release mapping for 1.1.7. Existing mappings remain in
[1.1.0](../v1.1.0/TRUST.md), [1.1.1](../v1.1.1/TRUST.md),
[1.1.2](../v1.1.2/TRUST.md), [1.1.3](../v1.1.3/TRUST.md), and
[1.1.4](../v1.1.4/TRUST.md).
Relay 1.1.6 ran in production from December 28 to December 29, 2026. Its verification
inputs are not published because its customer verifier disabled TLS certificate
validation. Relay 1.1.7 replaced it on December 29, 2026 at 00:27 UTC. Relay 1.1.5
was built but never deployed.
The retained endpoint receipt, recorded December 29, 2026 at 00:35 UTC, names D
as the production image; it is not fresh attestation evidence.
The retained publication record reports two equal images at D.
See [REPORT.md](../../REPORT.md) for this preparation's independent local result.
A source tag, public commit for this update, and immutable metadata URL remain
publication steps; no such identity is invented here.

The client policy, [production.json](production.json), is copied byte for byte from the retained
production trust file. It admits only D and the production subject. It admits no
previous image and makes no claim to match a currently published CLI version.
The [customer verifier](customer-verify.mjs) is built from engine source P,
`b70e63280debae0659344551afce1be3f634700b`, and equals R's public export.
Its source and bundle hashes are in [INPUTS.md](INPUTS.md). It validates the attested
TLS certificate with that certificate pinned as its CA and `rejectUnauthorized: true`.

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

Follow [REPRODUCE.md](../../REPRODUCE.md) at the `v1.1.7` source for clean runtime
checks and the full-image command, including the required local path provisioning
and exact compiler. The unchanged public snapshot reproduced D locally; the
[receipt](reproduction-result.json) records both builds. The pins are in
[reproduction.json](../../reproduction.json) at that source; [INPUTS.md](INPUTS.md)
lists their retained sources and remaining public input gaps.

Follow [VERIFY.md](../../VERIFY.md) for the customer verifier command. Use this
page and `production.json` from the same authenticated immutable metadata commit
after publication. The expected digest and required rollback argument are both D
for this singleton policy. Fresh connection-bound attestation remains necessary
to identify the running endpoint; a decoded token or local image rebuild does
not authenticate it. No live endpoint attestation was attempted for this preparation.
