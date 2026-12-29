# Relay 1.1.7 public verification preparation

Relay 1.1.6 ran in production from December 28 to December 29, 2026. Its verification
inputs are not published because its customer verifier disabled TLS certificate
validation. Relay 1.1.7 replaced it on December 29, 2026 at 00:27 UTC. Relay 1.1.5
was built but never deployed. Neither version has a release directory here.

## Local image reproduction

Two independent complete builds from a clean public snapshot reproduced
`sha256:a7599dbe0f04efc5eb1571d2ffde88cd64053a6a14e8d39077a733c656b22fed`.
Only the seven reproducer-owned path slots were supplied through `--local-paths`;
no source file was restored or edited. Both context hashes were
`58dae6a34d4c4ff5442bc8aefd3c53c0b6c85445346179f389f210d2772a4528`.
Both OCI archives also matched the retained archive at SHA-256
`c4e1f5162c68fb3ccd58587fe922a150d3b09961d39e0944954d3e078c4f0233`.
Archive equality is additional evidence; the OCI manifest digest identifies the image.

Both rebuilt customer verifier bundles hashed to
`96a6e2031b5d39a6ca3b98c9bce9c911b767a7ac5818eba14c5c9506e9ce8025`,
equal to `tools/customer-verify.mjs` and `releases/v1.1.7/customer-verify.mjs`.
The [reproduction receipt](releases/v1.1.7/reproduction-result.json) records both
manifest digests, all nine payload hashes, context hashes, and verifier hashes.
The run used the retained compiler at its fixed root and a new writable Docker
configuration with no registry credentials. A rebuild does not authenticate a
running endpoint.

## Source and input provenance

Runtime source R is `d6d2116794f793b870bbf2d9fcf105e8743bebe0`.
Engine source P is `b70e63280debae0659344551afce1be3f634700b`; the signed engine
identifies relay 1.1.7 and relay core 0.9.2. Bundle version is `2026-12-28.1`.

`export-v11.sh` at R performed its locked dependency install, 11 reproduction tests,
and two independent runtime rebuilds matching upstream byte for byte. The first
attempt rolled back its final tree swap at a sandbox mount; the unchanged exporter
then completed in a temporary destination without those mounts. Published
`source/`, licenses and notices equal that completed export. Its runtime closure
contains 210 first-party inputs, its build closure contains 70, and the combined
source set including explicit roots contains 255 files.

The maintained verifier is taken from P. Its source SHA-256 is
`7888e5b918d8b9f2717dab5ee0dfbc772555f93ee10eda2f637a5c7a3e3b26b3`.
P and R have identical verifier source; P's maintained bundle builder produces the
same 12,044 bytes as R's export and both independent public-snapshot rebuilds.
It pins the attested TLS certificate as its CA with `rejectUnauthorized: true`
and checks the exact health socket leaf. The bundle contains no zod or runtime
code generation.

The reviewed 1.1.2 `--local-paths` follow-up remains in `tools/reproduce.mjs`;
the unmodified export still lacks that follow-up. The existing compiler/path tools
and tests remain. The customer bundler's upstream comment now describes retained
license notices. The export's `tools/source-closure.json` audit remains unpublished;
`tools/build-owners.json` and `SHA256SUMS` describe the published build inputs.
Earlier release directories and their scanning waivers are unchanged.

[INPUTS.md](releases/v1.1.7/INPUTS.md) maps every metadata group to retained files.
The mapping regenerates the published 1.1.4 image metadata byte for byte. For both
releases, all 31 compressed OCI layers and decompressed diff IDs authenticate to
their descriptors/config; all nine payload layers match their recorded hashes.
The 22 base diff IDs also equal the pinned public base image's config.

## Checks

The source reproduction tests pass 11/11; path and compiler tests pass 4/4;
Claude review guard tests pass 181/181. The runtime-only command rebuilds both
runtime bundles matching `relay-1.1.7`. The export's two builds and the separate
two-image check above also pass.

The clean public inventory contains 339 `SHA256SUMS` entries. Complete added or
changed files, added diff lines, and the decoded credential ciphertext are scanned
with the exported credential-detection owner, with zero findings and no private
operator paths. No source redaction was needed.

The new verifier's pinned Semgrep 1.179.0 scan uses all six workflow configs:
203 applicable rules, one target, zero findings and zero errors. The whole-tree
workflow scan ran 506 applicable rules on 333 targets: one raw finding, the existing
1.1.0 TLS finding; the unchanged historical waiver accepts it, leaving zero
unwaived findings. The scan reported 17 warnings: 12 timeouts in historical
1.1.1–1.1.4 bundles and five partial-parse warnings in existing TypeScript/C files.
Seven files exceeded Semgrep's default 1 MB limit. These coverage limits do not
affect the separate complete scan of the new 12,044-byte verifier.
No Semgrep or CodeQL waiver is added for 1.1.7; existing release waivers remain unchanged.
CodeQL is unavailable locally, so `js/disabling-certificate-validation` and
`js/bad-code-sanitization` were not run. No CodeQL result is claimed.

Gitleaks v8.30.1 initially reported four nonsecret branch-range matches: two
Cloud KMS wrapped keys and the encrypted credential file hash in each image-build
result. Four exact commit/path/rule/line fingerprints are added to `.gitleaksignore`,
as for earlier releases; the subsequent branch-range scan reports zero leaks.
These fingerprints bind the reviewed branch commit and must be rescanned after
any history rewrite. No historical entry is changed.

## Upstream runtime and verifier tests

The export contains the runtime/build import closure, so upstream tests are
referenced here instead of adding them to `source/`. Focused tests run in a private
archive of exact R with a locked install and the core/setup packages built.
All the corresponding test source files are identical at P and R. The run covers
the 13 files named in PR #15's review fix as well as 1.1.7's TLS runtime and verifier
changes: 37 files, 1,004 tests, 1,003 passing, zero failures, one skipped because
IPv6 loopback is unavailable.

- Cost caps, proposal roles/context, settings, public reports and CLI output:
  `packages/core/src/llm/cost.test.ts`, `packages/core/src/stages/estimate.test.ts`,
  `packages/core/src/contracts/{agent-proposal,analysis-context,public-report}.test.ts`,
  `packages/core/src/settings.test.ts`, `adapters/{settings,analysis-results}.test.ts`,
  `cli/{relay-check,ci-end-to-end,json-output,incomplete-analysis}.test.ts`, and
  `contract/relay-start-settings.test.ts` (the PR #15 set).
- TLS bindings, schemas, hostnames, and release compatibility:
  `contract/{health-binding-value,relay-binding-constants,tls-identity-binding-value,cli-version,messages}.test.ts`,
  `gatekeeper/{attestation-error,channel-exporter,relay-tls,connection,console,attestation}.test.ts`,
  and `gatekeeper/trust/cloud-destination.test.ts`. These cover SAN/SPKI binding,
  wrong leaf/hostname/TLS policy rejection before source transfer, malformed identity
  records, readonly `tlsNames`, and attestation compatibility.
- TLS publication and runtime: `relay/{production-config,tls,tls-identity,production-startup.tls,runtime,channel,server}.test.ts`.
  These cover publication before listen, refresh/backoff and health margin,
  seven-day retirement with connection draining, cancellation and receipt flushing,
  and channel/health handling.
- Maintained and bundled verifier:
  `scripts/relay/public/customer-verify{,.tls,-environment,-cli}.test.ts` and
  `scripts/relay/public/customer-verifier-bundle.test.ts`. These cover unpublished
  certificates, the exact leaf even with the same key/hostname, invalid or expired
  TLS records, image mismatch, wrong digest, trust/environment/CLI checks, explicit
  staging tunnels, and bundle size/no-zod/no-code-generation/TLS-validation assertions.

## Public reproduction and publication gaps

Compiler pins equal 1.1.2's confirmed Ubuntu snapshot reconstruction; that compiler
reconstruction was not repeated here. The retained compiler must run at its fixed
embedded interpreter root. Seven operator paths remain `null` in public metadata;
[REPRODUCE.md](REPRODUCE.md) explains external path provisioning.

No tag or immutable metadata URL is created by this preparation. No published CLI
trust match or fresh endpoint attestation is asserted. The retained endpoint
receipt names D but does not authenticate a current connection; customers still
need the [connection-bound check](VERIFY.md). The [CLI proposal](releases/v1.1.7/VERIFY-PROPOSAL.md)
adds no CLI feature in this publication.
