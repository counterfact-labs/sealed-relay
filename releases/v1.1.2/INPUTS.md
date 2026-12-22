# Relay 1.1.2 input provenance

All release pins come from retained release files. This page uses their basenames;
operator filesystem paths are not part of this public export. The exact ciphertext
files are published here. Customer verifier bundles carry the stated hostname redaction. Build and publication records remain retained evidence;
the local handoff includes their full value-to-source table.

| Published value or field | Retained source |
| --- | --- |
| Runtime and child SHA-256, Node, npm, esbuild, relay version | Step 4 `public-source/reproduction.json` |
| Current `source/`, `tools/`, licenses and notices | Step 4 `public-source/`, except the explicit staging-hostname redaction below |
| Upstream source commit and epoch | `build/build.json`: `sourceCommit`, `sourceEpoch`; agrees with `release.json` |
| `image.config` pins, including compiler kind/version/executable/directory hashes, image and frontend, Docker/Buildx/BuildKit and engine identity/resource policy | `release.json`, with seven local path fields redacted to `null` |
| `image.publicKey` | Exact PEM bytes in `public.pem`; file hash agrees with `build/build.json.payloadSha256["app/release.pub"]` |
| Ordered `image.baseDiffIds` | Authenticated `build/image.tar` image-config `rootfs.diff_ids` base prefix; agrees with local inspection of the pinned base image |
| `image.payloadSha256`, all nine entries | `build/build.json.payloadSha256` |
| `image.modelCredentialSha256` | `build/build.json.modelCredentialSha256`, agrees with `credential.json.ciphertextSha256` and a local hash of decoded ciphertext |
| `image.contextSha256` | `build/build.json.builds[0].contextSha256`, equal to build 1 |
| `image.digest` | `build/build.json.imageDigest`, both build manifest digests and `published.json.remoteDigest`; authenticated OCI archive manifest agrees |
| `sealed.json` | Exact bytes of `seal.json.sealed.json`; hash agrees with `seal.json.bundleSha256` and build payload pin |
| `engine-sealed.json` | Exact bytes of `engine.json`; serialized file hash agrees with build payload pin, distinct from engine artifact identity |
| `model-credential.enc` | Canonical base64 plus newline of `credential.json.ciphertext`, as specified by exported `credentialFileBytes` |
| `production.json` | Exact bytes of `singleton-trust.json` |
| `customer-verify.mjs` | Step 4 `public-source/tools/customer-verify.mjs`, with the same hostname redaction as the source |
| Production endpoint and intended digest | `endpoint.json.result`; not a fresh attestation receipt |

## Payload file hashes

These are hashes of serialized file bytes at their image paths. The credential's
decoded ciphertext hash is a separate value in `reproduction.json`.

| Image path | SHA-256 |
| --- | --- |
| `app/runtime.mjs` | `bee6d8c6040a7b750f5fda8f3a2935db4aabfaae326fbd002ad53fb58ae8c4c5` |
| `app/release.pub` | `a613ceeda4217fe8525954b5bfa02bfe9d3972c08fe2c613e52bf9446f66d244` |
| `opt/counterfact/bundle/sealed.json` | `88a4282481fb6237735828bb6b28f558f08fdf6b30ece9d0819161d0d7cd41e7` |
| `opt/counterfact/relay/model-credential.enc` | `7acd84061d5c1cf37b17b957fa1c419d4fe789896d8768c13d30a9aee5c6abc6` |
| `app/lock-root` | `781cb3785cfa893d268ec4fbdda243e57bd95b7afdce98a47a89589ad5dcfa4f` |
| `opt/counterfact/bundle/engine-sealed.json` | `61f5cd926cdce40623c1dd195c1a90e6c33f414aab095dce1974079b01addd71` |
| `nodejs/engine-bootstrap.mjs` | `b71fa6bbf0c32a4c0319ab7f220bba1690328d993061fd3173aa8099be80ec43` |
| `nodejs/engine-channel.node` | `65e7c986870753ddb405f154c4f0cf094f6a55250f8f4fac2ddecdb7d5389830` |
| `app/engine-resources.json` | `6f7217b1e2a0076f070acfe792a0b27ff2b5eab2b84fbed6f38706660e2ae31e` |

## Source hostname redaction

A newly introduced staging hostname is replaced by `REDACTED_STAGING_HOSTNAME`
in the following files. The hashes below identify their original retained bytes;
they are required for the optional local restoration in REPRODUCE.md. The two
published verifier copies have the same redaction. The original local reproduction
receipt applies to restored original export bytes, not this unchanged public snapshot.

| File | Original SHA-256 | Retained source |
| --- | --- | --- |
| `source/relay/production-config.ts` | `f0842d0d5766144c92cbe09f2c5d18c9379385bcc5485c2c13c2f5c0a21fb348` | Step 4 `public-source/source/relay/production-config.ts` |
| `tools/customer-verify.mjs` | `94bfc769758bf19f31ed3a2738c5ca906f0c97351ace1f4ef2732a2e22334742` | Step 4 `public-source/tools/customer-verify.mjs` |
| `releases/v1.1.2/customer-verify.mjs` | `94bfc769758bf19f31ed3a2738c5ca906f0c97351ace1f4ef2732a2e22334742` | Step 4 `public-source/tools/customer-verify.mjs` |

## Explicit gaps

Seven operator path fields in `image.config` are `null`: `workloadTrust.path`,
`trustValues.path`, `cloudConfig.path`, `startup.path`, `credential.path`,
`imageSigning.publicKey.path`, and `nativeCompiler.root`. All their hash pins
remain present. The complete-image helper accepts a separate reproducer-owned
`--local-paths` JSON file and fills these slots only in private output metadata,
leaving published metadata and release pins unchanged, as documented in
[REPRODUCE.md](../../REPRODUCE.md).

The unchanged public runtime and image cannot reproduce after the hostname redaction.
The original source files have no supplied public download. The private original
build configuration is no longer required. Exact Ubuntu package versions and a
compiler assembly/checking procedure are supplied, and the
pinned compiler was rebuilt from a dated public Ubuntu snapshot. Its hashed ELF bytes embed a fixed
interpreter path; REPRODUCE.md explains that constraint without changing those bytes.
No source tag, public source commit for this update, or immutable metadata URL
has been published by this preparation. No matching published CLI version or
fresh endpoint attestation is claimed. No private key or plaintext credential
is an input to these offline reproduction checks.
