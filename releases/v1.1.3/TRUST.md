# Relay 1.1.3 verification

The analysis algorithm ships sealed. The public source includes the relay
runtime, attestation verifier, native confinement code, and image build owners.
The encrypted bundle, engine, and model credential are published in this release
directory. Reproduction needs their ciphertext only.

## Release identities

| Item | Value |
| --- | --- |
| Proposed public source tag | `v1.1.3` (not created by this preparation) |
| Upstream runtime source commit | `47555ebed04cbb35d8044d38680fa7db60cfddb3` |
| Relay version | `relay-1.1.3` |
| Image digest, D | `sha256:118accaf64879512bbb98db75e5e7b7f7975fa8e4cda19c434b30254a58d0976` |
| Image repository | `us-central1-docker.pkg.dev/hosted-web-504419/relay/runtime` |
| Signed bundle version | `2026-12-21.1` |
| Sealed bundle file SHA-256 | `5fdd080665478605299b8754df4d0b4612e22d3ecd5cde6201289c6dc4681142` |
| Engine logic commit | `54081e012524c0a83e77f70b465ca05dbf425180` |
| Build context SHA-256 | `d9b4ef2c14cdacb0fd1eb309e8fb30a4678a3bcb754d0bc9fcb61224b63161ed` |

This is the release mapping for 1.1.3. Existing mappings remain in
[1.1.0](../v1.1.0/TRUST.md), [1.1.1](../v1.1.1/TRUST.md), and [1.1.2](../v1.1.2/TRUST.md).
The retained endpoint receipt, recorded December 21, 2026 at 17:44 UTC, names D as the production
image. Relay 1.1.4 later replaced this image on the same production machine;
the 1.1.4 release packet records D as its previous image digest.
The retained publication record reports two equal images at D.
See [REPORT.md](../../REPORT.md) for this preparation's independent local result.
A source tag, public commit for this update, and immutable metadata URL remain
publication steps; no such identity is invented here.

The client policy, [production.json](production.json), is copied byte for byte from the retained
production trust file. It admits only D and the production subject. It admits no
previous image and makes no claim to match a currently published CLI version.
The [customer verifier](customer-verify.mjs) is copied unchanged from the public export.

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

Follow [REPRODUCE.md](../../REPRODUCE.md) at the `v1.1.3` source for clean runtime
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
not authenticate it. This preparation makes no live endpoint or cloud calls.
