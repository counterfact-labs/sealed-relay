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
and two independent runtime rebuilds matching upstream byte for byte. Published
`source/`, licenses and notices equal that export. Its runtime closure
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

The published customer verifier TLS tests in `tools/customer-verify.test.ts` pass 10/10.

The clean public inventory contains 340 `SHA256SUMS` entries. Complete added or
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

Gitleaks v8.30.1 reported four nonsecret matches in the retained publication history:
two Cloud KMS wrapped keys and the encrypted credential file hash in each
image-build result. Four exact commit/path/rule/line fingerprints are added to
`.gitleaksignore`, as for earlier releases. They bind retained publication commit
`c38f6e87698a872e58d6819f17f49ed4e11854b0`, the first commit of this branch. A scan
of the branch range from `main` reports no leaks with these entries. A squash merge
gives the values a new commit ID, so the push scan on `main` can report the same four
matches again, as it did after #14. No historical entry is changed.

## Upstream runtime and verifier tests

The export contains the runtime/build import closure, so upstream tests are
referenced here instead of adding them to `source/`. The publication test run
used a private archive of exact R with a locked install and the core/setup
packages built: 39 files, 1,035 tests, 1,034 passing, zero failures, one skipped
because IPv6 loopback is unavailable. The 1.1.6 and 1.1.7 test files named below
are present at R; the publication run covered the 13 files for 1.1.6 and 24
contract, gatekeeper, runtime and verifier files for 1.1.7, plus the two reservation
transport test files.

### Retained 1.1.4 coverage

These modules are unchanged from 1.1.4 and equal their upstream copies at R.
The named upstream tests remain present. The native harnesses
(`relay/native/engine-control-harness.c`, `engine-resource-control-harness.c`, and
`engine-resources.test.c.txt`) include the `.c` files directly. These historical
tests were not rerun for this publication.

- `transport/private-carrier.ts` (`sealPrivateCarrier`, `openPrivateCarrier`):
  `transport/private-carrier.test.ts`. "private carriers use fresh hybrid
  encryption bound to the reviewed recipient and exact challenge" checks the
  round trip and refuses a changed `bindingSha256`, a changed `recipientSha256`, a
  modified ciphertext, a zeroed tag, and a binding with a different nonce set.
  "recipient pins reject private, noncanonical, weak and mismatched public keys"
  refuses a wrong recipient key. "private carriers require a full GCM tag and
  nonempty authenticated ciphertext" refuses truncated tags and empty ciphertext,
  and "maximum staging tokens and escaped report bytes fit in one authenticated
  carrier" checks the size limit. The envelope schema has
  `contract/private-carrier.test.ts`.
- `relay/native/engine-spawner.c`: `relay/native/engine-spawner.test.ts` ("the
  fixed control wire refuses malformed packets and extra descriptors") and
  `relay/native/engine-resources.test.ts` ("the native spawner gates exec on
  placement, reuses only reaped slots and contains a child loss").
- `relay/native/engine-resources.c`: `relay/native/engine-resources.test.ts`,
  including "staging resource observations reject malformed counters and count
  newline-separated slot members", "staging snapshot failures and out-of-policy
  slots leave the native spawner and siblings usable", and "staging placement
  contains a dead child while live-child and resource-integrity failures remain
  fatal".
- `relay/staging-native-acceptance.ts`: `relay/staging-native-acceptance.test.ts`,
  including "the fixed schedule refuses single-slot and changed policy inputs
  before any spawn", "malformed hardened-child observations close all created
  children and cannot produce a report", and "a failed native controller snapshot
  closes the child before returning a fixed refusal".
- `packages/core/src/conventions/content-secrets.ts`:
  `packages/core/src/conventions/content-secrets.test.ts`, including "environment
  reference placeholders require uppercase names", "a whole GitHub Actions context
  reference is a placeholder and an expression with a literal is not", and
  "finding collection handles unordered matches, duplicate kinds and line
  boundaries".
- `transport/sts.ts`: `transport/sts.test.ts`, including "only HTTP 400 or 403
  with the exact expected condition refusal counts", "curl returns only the status
  and classification, dropping access tokens and response text", and "OIDC
  authentication refuses HTTP success without a valid credential and suppresses
  all private errors".

### Changes carried from 1.1.6

Each module below equals its upstream copy at R. The 13 named test files are
included in the publication run above. These changes cover explicit cost caps,
proposal context, saved reports, settings and CLI output.

- `packages/core/src/llm/cost.ts` (`sumEstimate`, `overCap`, `assertEstimateWithinCap`,
  with no default cap): `packages/core/src/llm/cost.test.ts` ("estimates without a
  caller cap remain informational above both dollar limits" and "an estimate within
  an explicit cap remains usable after checking the cap") and
  `packages/core/src/stages/estimate.test.ts` ("an estimate above twenty dollars
  proceeds unless the previous limits are selected" and "an explicit estimate cap
  refuses with the no-amount sentence").
- `contract/cli-refusals.ts` (the secret-scan message with listed files):
  `cli/relay-check.test.ts`, "a credential outside Git is named without asking for
  a commit" and "a credential outside the proposed agent files is named, with how
  to fix it".
- `contract/console.ts` (`runNotice` and a fixed finding's `headline` and
  `ifLeft`): `cli/ci-end-to-end.test.ts`, "a last-run notice in the saved receipt
  keeps the CI comparison and findings in the JSON line", and
  `cli/json-output.test.ts`, "a fixed finding".
- `packages/core/src/contracts/agent-proposal.ts` (`namedProposalRoles`):
  `packages/core/src/contracts/agent-proposal.test.ts`, "only named proposal
  entries assign explicit roles, with normalized paths and first entry precedence".
- `packages/core/src/contracts/analysis-context.ts` (`proposalOrigin` refinement):
  `packages/core/src/contracts/analysis-context.test.ts`, "the preparation context
  carries config origin only alongside a proposal".
- `packages/core/src/contracts/public-report-schema.ts` and `public-report.ts`
  (`refusedFiles[].testFile`): `packages/core/src/contracts/public-report.test.ts`,
  "public reports preserve deliberate test skips through projection and schema
  validation", and `adapters/analysis-results.test.ts`, "previous analysis omits
  local test markers without changing the saved report".
- `packages/core/src/settings.ts`, `packages/core/src/contracts/relay-analysis.ts`
  and `adapters/settings.ts` (`CF_ANALYSIS_COMPLETENESS`, `CF_FOLDER_AGENT_OWNERSHIP`,
  and startup settings without a provider key): `adapters/settings.test.ts`
  ("completeness output switch is validated and captured without reaching engine
  requests or scope identity", "new runs reject invalid grounding, definition,
  folder ownership and proposal disclosure choices after caller precedence", and
  "startup captures relay transport without reading provider credentials"),
  `packages/core/src/settings.test.ts` ("folder ownership uses the saved choice
  across engine handoffs and stays out of model requests"),
  `cli/incomplete-analysis.test.ts` ("disabling completeness saves the old findings
  JSON for test credentials and oversized files"), and
  `contract/relay-start-settings.test.ts`.

### Changes in 1.1.7

Each module below equals its upstream copy at R. The maintained verifier also
equals P. The mappings identify the tests for each change, including reservation
transport coverage.

- `contract/attestation.ts`, `contract/relay-hostnames.ts`, and
  `relay/production-config.ts`: `relay/production-config.test.ts`, including
  "startup TLS names come from reviewed production or staging facts" and
  "generated release facts may declare tlsNames as a readonly literal".
  `contract/tls-identity-binding-value.test.ts` checks the certificate, hostname
  and bounded token schema shared by the reservation and public record.
- `contract/health-binding.ts` and `contract/health-binding-value.ts`:
  `contract/health-binding-value.test.ts`, including "the validated health
  calculation and validating entry agree on every fact and TLS exporter".
  This covers the unchanged nonce vector and canonical key order.
- `contract/relay-binding-constants.ts` and `transport/tls-exporter.ts`:
  `contract/relay-binding-constants.test.ts` checks the shared health audience
  and exporter label; `relay/channel.test.ts` exercises evidence on real TLS
  sockets, including "the relay refuses TLS 1.2 before issuing attestation or
  accepting source".
- `contract/messages.ts` and `contract/tls-identity-binding-value.ts`:
  `contract/messages.test.ts` and `contract/tls-identity-binding-value.test.ts`
  cover the public wire contract, certificate SPKI binding, bounded identity
  records and a standalone build without zod or runtime code generation.
- `gatekeeper/attestation.ts` and `gatekeeper/attestation-error.ts`:
  `gatekeeper/attestation.test.ts` and `gatekeeper/attestation-error.test.ts`
  check development attestation compatibility and shared error class identity.
- `gatekeeper/channel-binding.ts` and `gatekeeper/channel-exporter.ts`:
  `gatekeeper/channel-exporter.test.ts` checks unchanged base64url encoding,
  length/type rejection and error identity; `gatekeeper/connection.test.ts`,
  `gatekeeper/console.test.ts`, and `gatekeeper/relay-tls.test.ts` check
  authenticated connections, including refusal of a different trusted leaf
  before requesting exporter attestation.
- `gatekeeper/trust/cloud-destination.ts`, `gatekeeper/trust/identity.ts`, and
  `gatekeeper/trust/release.ts`: `gatekeeper/trust/cloud-destination.test.ts`,
  "release schemas and relay identity share the frozen cloud destination".
- `relay/tls.ts`: `relay/tls.test.ts`, including "production TLS generation
  requires explicit DNS names", "workload certificates carry every compiled
  DNS name and the hash of their SPKI DER", and "Node validates the workload
  leaf as its sole CA and refuses the wrong name or a different key".
- `relay/tls-identity.ts`: `relay/tls-identity.test.ts` covers initial publication,
  refresh/backoff, health expiry margins and retirement before certificate expiry.
- `relay/production-startup.ts`: `relay/production-startup.tls.test.ts`, including
  "startup publishes its exact TLS certificate before constructing or listening
  on the server" and "startup drains calls, flushes receipts and closes resources
  before exiting seven days before certificate expiry".
- `relay/handle.ts`: `relay/runtime.test.ts`, "draining refuses new paid calls,
  waits for an active call and leaves failed usage and delivery receipts flushable";
  `relay/production-startup.tls.test.ts`, "retirement cancels a stalled paid call
  and persists its resulting usage before exit". These cover tracking active
  calls, shutdown cancellation and the separate receipt flush.
- `relay/reservations.ts`: `relay/production-reservations.test.ts` exercises the
  exposed `send` method with a TLS identity action and action-bound evidence;
  `relay/reservations.test.ts` covers compiled billing destinations, bounded
  evidence and stable receipt retry identities.
- `relay/server.ts`: `relay/server.test.ts`, including "production serves
  validated TLS 1.3 using startup credentials without a host OpenSSL executable"
  and "production accepts startup TLS and still refuses mismatched keys and
  development handlers"; `relay/channel.test.ts` covers channel/health handling.
- `source/scripts/relay/public/customer-verify.mjs`, bundled as
  `tools/customer-verify.mjs` and `releases/v1.1.7/customer-verify.mjs`:
  `scripts/relay/public/customer-verify.test.ts`,
  `scripts/relay/public/customer-verify.tls.test.ts`,
  `scripts/relay/public/customer-verify-environment.test.ts`, and
  `scripts/relay/public/customer-verify-cli.test.ts` cover unpublished or
  different certificates, invalid/expired TLS records, wrong images/digests,
  trust policy equality and explicit staging tunnels.
  `scripts/relay/public/customer-verifier-bundle.test.ts` covers the bundle's
  size, dependency boundary and enabled certificate validation.
  `tools/customer-verify.test.ts` exercises the published bundle with local TLS
  fixtures, staging override gates and the health identity's image digest.

`contract/cli-version.ts`, `relay/production-release.ts`, the package manifests,
and `scripts/source-boundary.ts` change version constants, release pins and
closure lists. `contract/cli-version.test.ts`, the runtime-only check and the
two-image check cover them. `tools/customer-verifier-bundle.ts` changes only its
license-notice comment; both image builds rebuilt the bundle and matched its hash.

A replay of the two TLS name tests against 1.1.4's `relay/tls.ts` fails both with
assertion errors; against R's implementation it passes both. Upstream development
test-first logs are not available.

## Public reproduction and publication gaps

Compiler pins equal 1.1.2's confirmed Ubuntu snapshot reconstruction; that compiler
reconstruction was not repeated here. The retained compiler must run at its fixed
embedded interpreter root. Seven operator paths remain `null` in public metadata;
[REPRODUCE.md](REPRODUCE.md) explains external path provisioning.

No tag or immutable metadata URL is created by this preparation. The trust file
installed by published CLI 0.4.18 is byte for byte equal to
[production.json](releases/v1.1.7/production.json). No fresh endpoint attestation
is asserted. The retained endpoint
receipt names D but does not authenticate a current connection; customers still
need the [connection-bound check](VERIFY.md). The [CLI proposal](releases/v1.1.7/VERIFY-PROPOSAL.md)
adds no CLI feature in this publication.
