# Relay 1.1.7 input provenance

All release pins come from retained release files. This page uses their basenames;
operator filesystem paths are not published. The exact ciphertext files are
included here. Build and publication records remain retained evidence. The same
field mapping regenerates the published 1.1.4 `reproduction.json.image` byte for byte.

| Published value or field | Retained source |
| --- | --- |
| Runtime and child SHA-256, Node, npm, esbuild, relay version | `export-v11.sh` public export of runtime source R, `d6d2116794f793b870bbf2d9fcf105e8743bebe0`: `reproduction.json` |
| Current `source/`, licenses and notices | The same public export, byte for byte |
| Current `tools/` | The same export; `tools/reproduce.mjs` retains the reviewed 1.1.2 `--local-paths` follow-up, and the compiler/path tools and tests remain. The customer bundler includes the upstream comment update. The export's `tools/source-closure.json` audit is not published. |
| Runtime source commit and epoch | `build/build.json.sourceCommit` and `sourceEpoch`, agreeing with the exact build configuration, `runtime-merge.json.R`, and export |
| Engine source P | `runtime-merge.json.P`, `build/build.json.engine.logicCommit`, and the signed engine identity: `b70e63280debae0659344551afce1be3f634700b` |
| `image.config` pins, including compiler hashes, image/frontend, Docker/Buildx/BuildKit and engine policy | Exact `release.json` whose serialized SHA-256 is `d190d108b2fa8b9e753fcd6f4d1079dbb4ef74b5592fbe27d1a0356ba31eab60`, equal to `build/build.json.configSha256`; seven operator path fields become `null`. The older `retained/release.json` is not the build configuration. |
| `image.publicKey` | Exact `release-public.pem` bytes beside the build configuration; SHA-256 equals `build/build.json.payloadSha256["app/release.pub"]` |
| Ordered `image.baseDiffIds` | Content-addressed manifest/config from `build/image.tar`: first 22 `rootfs.diff_ids`, equal to the pinned public base image's config |
| `image.payloadSha256`, all nine entries | `build/build.json.payloadSha256` |
| `image.modelCredentialSha256` | `build/build.json.modelCredentialSha256`, equal to `credential.json.ciphertextSha256` and SHA-256 of decoded ciphertext |
| `image.contextSha256` | Both `build/build.json.builds[].contextSha256` values |
| `image.digest` | `build/build.json.imageDigest`, both build manifest digests, `published.json.remoteDigest`, authenticated OCI archive manifest, and `swapped-vm.json.imageDigest` |
| `sealed.json` | Exact `seal.json.sealed.json` bytes; SHA-256 equals `seal.json.bundleSha256` and build payload pin |
| `engine-sealed.json` | Exact `engine.json` bytes; file SHA-256 equals build payload pin and is distinct from engine artifact identity |
| `model-credential.enc` | Canonical base64 plus newline of the exact referenced `credential.json.ciphertext`. Configuration pins the credential file at SHA-256 `e873046e3474547a9879069282e7ddf902a241339fd24a303108e3014ec8f480`. It reuses the December 20 encrypted credential and equals `releases/v1.1.2/model-credential.enc`. |
| `production.json` | Exact `production-trust.json` bytes |
| `customer-verify.mjs` | Bundle built with P's `scripts/relay/public/customer-verifier-bundle.ts` from P's `scripts/relay/public/customer-verify.mjs`; byte-identical to R's public export and `tools/customer-verify.mjs` |
| `reproduction-result.json` | `verification.json` from this preparation's independent two-image rebuild of the public snapshot |
| Production endpoint and intended digest | `endpoint.json.result` recorded December 29, 2026 at 00:35 UTC; not fresh attestation evidence |

## Customer verifier identity

The maintained verifier source at P has SHA-256
`7888e5b918d8b9f2717dab5ee0dfbc772555f93ee10eda2f637a5c7a3e3b26b3`.
Its 12,044-byte standalone bundle has SHA-256
`96a6e2031b5d39a6ca3b98c9bce9c911b767a7ac5818eba14c5c9506e9ce8025`.
P and R contain identical maintained verifier source. The P bundle, R export,
and both independent public-snapshot rebuilds agree byte for byte.

The verifier authenticates the published TLS identity through the installed CLI,
uses the attested certificate as its CA with `rejectUnauthorized: true`, and checks
the exact health socket leaf certificate. It contains no zod or runtime code
generation. No Semgrep or CodeQL waiver is added for this verifier; historical
release waivers are unchanged. See [REPORT.md](../../REPORT.md) for scan results.

## Payload file hashes

These hash serialized file bytes at their image paths. The decoded credential
ciphertext hash is a separate value in `reproduction.json`.

| Image path | SHA-256 |
| --- | --- |
| `app/runtime.mjs` | `b772b7cc46140e8023c68099f8de7350eed42310dcd6fa1f870bcefdc388825f` |
| `app/release.pub` | `a613ceeda4217fe8525954b5bfa02bfe9d3972c08fe2c613e52bf9446f66d244` |
| `opt/counterfact/bundle/sealed.json` | `e9a84932acfa7bb1ddbca92f0b8a323a4f09bf612749f6e3603b7beee98919e7` |
| `opt/counterfact/relay/model-credential.enc` | `7acd84061d5c1cf37b17b957fa1c419d4fe789896d8768c13d30a9aee5c6abc6` |
| `app/lock-root` | `781cb3785cfa893d268ec4fbdda243e57bd95b7afdce98a47a89589ad5dcfa4f` |
| `opt/counterfact/bundle/engine-sealed.json` | `b1cf0f3ad952cdb24fb75932801e62b1af7a0cd0a724de263a09f64d70a3328c` |
| `nodejs/engine-bootstrap.mjs` | `d074f173c391cecd085b020fd7681ada10404c1f72690fcad4e213e6bd950414` |
| `nodejs/engine-channel.node` | `65e7c986870753ddb405f154c4f0cf094f6a55250f8f4fac2ddecdb7d5389830` |
| `app/engine-resources.json` | `6f7217b1e2a0076f070acfe792a0b27ff2b5eab2b84fbed6f38706660e2ae31e` |

## Source and explicit gaps

No source redaction was needed. All source bytes equal R's export. The staging
hostname redacted in 1.1.2 is absent. Runtime and image rebuilds use the published
source unchanged; only reproducer-owned paths are supplied separately.

Seven `image.config` paths are `null`: `workloadTrust.path`, `trustValues.path`,
`cloudConfig.path`, `startup.path`, `credential.path`,
`imageSigning.publicKey.path`, and `nativeCompiler.root`. Hash pins remain present.
The `--local-paths` helper fills these only in private output metadata, as
[REPRODUCE.md](../../REPRODUCE.md) explains.

Compiler pins equal 1.1.2's. The confirmed Ubuntu snapshot reconstruction was not
repeated for this preparation; the local run used the retained compiler at its
fixed embedded interpreter root. No tag or immutable metadata URL is created by
this preparation. The trust file installed by published CLI 0.4.18 is byte for
byte equal to `production.json`. No fresh endpoint attestation is asserted. The rollout handoff records replacement at December 29,
2026 at 00:27 UTC; `swapped-vm.json` identifies the replacement digest but has no
timestamp. No private key or plaintext credential is needed for offline reproduction.
