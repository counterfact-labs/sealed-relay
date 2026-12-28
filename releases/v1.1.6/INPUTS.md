# Relay 1.1.6 input provenance

All release pins come from retained release files. This page uses their basenames;
operator filesystem paths are not part of this public export. The exact ciphertext
files are published here. Source and verifier bytes are published unchanged from
the public export. Build and publication records remain retained evidence. The
same field mapping regenerates the published 1.1.4 metadata byte for byte.

| Published value or field | Retained source |
| --- | --- |
| Runtime and child SHA-256, Node, npm, esbuild, relay version | `export-v11.sh` public export of `0a6940f89575eab6aade7f3a1ca4eb7a2668cb4f`: `reproduction.json` |
| Current `source/`, licenses and notices | The same public export, byte for byte |
| Current `tools/` | The same public export, byte for byte; `tools/reproduce.mjs` keeps the 1.1.2 `--local-paths` follow-up because its exported bytes equal the 1.1.2 original export; the 1.1.2 compiler and path tests remain; the export's `tools/source-closure.json` audit is not published, as in 1.1.2 |
| Upstream source commit and epoch | `build/build.json`: `sourceCommit`, `sourceEpoch`; agrees with `release.json` and the export |
| `image.config` pins, including compiler kind/version/executable/directory hashes, image and frontend, Docker/Buildx/BuildKit and engine identity/resource policy | `release.json` (file SHA-256 equals `build/build.json.configSha256`), with seven local path fields redacted to `null` |
| `image.publicKey` | Exact PEM bytes in `release-public.pem`; file hash agrees with `build/build.json.payloadSha256["app/release.pub"]` |
| Ordered `image.baseDiffIds` | Authenticated `build/image.tar` image-config `rootfs.diff_ids` base prefix; agrees with local inspection of the pinned base image |
| `image.payloadSha256`, all nine entries | `build/build.json.payloadSha256` |
| `image.modelCredentialSha256` | `build/build.json.modelCredentialSha256`, agrees with `credential.json.ciphertextSha256` and a local hash of decoded ciphertext |
| `image.contextSha256` | `build/build.json.builds[0].contextSha256`, equal to build 1 |
| `image.digest` | `build/build.json.imageDigest`, both build manifest digests and `published.json.remoteDigest`; authenticated OCI archive manifest agrees |
| `sealed.json` | Exact bytes of `seal.json.sealed.json`; hash agrees with `seal.json.bundleSha256` and build payload pin |
| `engine-sealed.json` | Exact bytes of `engine.json`; serialized file hash agrees with build payload pin, distinct from engine artifact identity |
| `model-credential.enc` | Canonical base64 plus newline of `credential.json.ciphertext`. This release reuses the December 20 encrypted credential: `retained.json.credential` and `release.json.credential.sha256` name the same `credential.json` used for 1.1.2, and the file equals `releases/v1.1.2/model-credential.enc` |
| `production.json` | Exact bytes of `production-trust.json` |
| `customer-verify.mjs` | Exact bytes of the public export's `tools/customer-verify.mjs` |
| `reproduction-result.json` | `verification.json` from this preparation's two-image local run of the unchanged public snapshot |
| Production endpoint and intended digest | `endpoint.json.result`; not a fresh attestation receipt |

## Payload file hashes

These are hashes of serialized file bytes at their image paths. The credential's
decoded ciphertext hash is a separate value in `reproduction.json`.

| Image path | SHA-256 |
| --- | --- |
| `app/runtime.mjs` | `ccaca43bfed040ef2d56cbc8575e7aba411d598445cf06b6b55f6182b72d1e13` |
| `app/release.pub` | `a613ceeda4217fe8525954b5bfa02bfe9d3972c08fe2c613e52bf9446f66d244` |
| `opt/counterfact/bundle/sealed.json` | `1578efb8d53f9a3eecea21257f8486c047fb61c0aa389cf63c46e412adce3b10` |
| `opt/counterfact/relay/model-credential.enc` | `7acd84061d5c1cf37b17b957fa1c419d4fe789896d8768c13d30a9aee5c6abc6` |
| `app/lock-root` | `781cb3785cfa893d268ec4fbdda243e57bd95b7afdce98a47a89589ad5dcfa4f` |
| `opt/counterfact/bundle/engine-sealed.json` | `6c4d65030755fd5390746ad4cd24ea7cb8a3f6acddc595bcd8b6421d8e19d916` |
| `nodejs/engine-bootstrap.mjs` | `d074f173c391cecd085b020fd7681ada10404c1f72690fcad4e213e6bd950414` |
| `nodejs/engine-channel.node` | `65e7c986870753ddb405f154c4f0cf094f6a55250f8f4fac2ddecdb7d5389830` |
| `app/engine-resources.json` | `6f7217b1e2a0076f070acfe792a0b27ff2b5eab2b84fbed6f38706660e2ae31e` |

## Source redaction

No source redaction was needed. The staging hostname redacted from 1.1.2 is
absent at this source commit: the staging billing endpoint is now a build-time
value, and neither the exported source, the tools, nor the customer verifier
bundle contains a staging service hostname. The published `source/`, `tools/`
and verifier bytes therefore match the public export except for the documented
1.1.2 tool follow-up above, and the public snapshot reproduces the release
runtime and image unchanged.

## Explicit gaps

Seven operator path fields in `image.config` are `null`: `workloadTrust.path`,
`trustValues.path`, `cloudConfig.path`, `startup.path`, `credential.path`,
`imageSigning.publicKey.path`, and `nativeCompiler.root`. All their hash pins
remain present. The complete-image helper accepts a separate reproducer-owned
`--local-paths` JSON file and fills these slots only in private output metadata,
leaving published metadata and release pins unchanged, as documented in
[REPRODUCE.md](../../REPRODUCE.md).

The native compiler pins equal the 1.1.2 pins. The 1.1.2 rebuild from a dated
public Ubuntu snapshot therefore applies to this release, but it was not repeated
for this update; the local run used the retained compiler tree. Its hashed ELF
bytes embed a fixed interpreter path, as REPRODUCE.md explains.
No source tag, public source commit for this update, or immutable metadata URL
has been published by this preparation. No matching published CLI version or
fresh endpoint attestation is claimed. The retained files include no deployment
record with a replacement time, so TRUST.md cites the endpoint receipt time.
No private key or plaintext credential is an input to these offline reproduction checks.
