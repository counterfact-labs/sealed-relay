# Relay 1.1.6 public verification preparation

## Local image reproduction

Two independent complete builds from a clean snapshot of this unchanged public
tree reproduced the target image
`sha256:c169f95ceb7fee03e239258d53b224cc41b433709ce1e97deae90c0e101e54b7`.
Only the seven reproducer-owned path slots were supplied, through
`--local-paths`; no source file was restored or edited. Both context hashes were
`f681549218eef9a2f3110ec863577c2484c259b81e125f56f916c6f46fcf12f3`. Both OCI archive hashes also matched the retained archive, although
archive hash equality is not the image identity check. Both rebuilt customer
verifier bundles hashed to `5581c486901b395b51181b5929fdd494f18f326b96624ddae0c9ae4da1b76245`, equal to the published
`tools/customer-verify.mjs` and `releases/v1.1.6/customer-verify.mjs`. The
[reproduction receipt](releases/v1.1.6/reproduction-result.json) records both
OCI manifest digests, payload hashes, context hashes, and customer verifier hashes.
The two-image command took 38 seconds locally with the exact retained native
compiler at its fixed root and a new writable `DOCKER_CONFIG` containing no
registry credentials. A local image rebuild does not authenticate a running endpoint.

## Inputs and checks

The current source and build owners come from `export-v11.sh` run at upstream commit
`0a6940f89575eab6aade7f3a1ca4eb7a2668cb4f`. The export performed its own locked dependency install, test run and
two standalone runtime rebuilds, which matched the upstream runtime byte for byte.
Every `source/` file, the licenses and notices, and the customer verifier equal
that export. In `tools/`, the exported `reproduce.mjs` was byte-identical to the
1.1.2 original export, so the reviewed 1.1.2 `--local-paths` follow-up is kept; the
1.1.2 compiler and path tools and their tests remain. The export's
`tools/source-closure.json` audit is not published, matching 1.1.2;
`tools/build-owners.json` and `SHA256SUMS` describe the current published closure.
Earlier `releases/` directories are unchanged.

The exact sealed bundle, signed encrypted engine, canonical encrypted credential
file, singleton trust JSON, and customer verifier are in `releases/v1.1.6/`.
[INPUTS.md](releases/v1.1.6/INPUTS.md) maps every metadata group to retained
source files and lists all nine payload hashes. The image metadata was generated
from those retained files with the field mapping that regenerates the published
1.1.4 metadata byte for byte, and the base layers match a local inspection of the
pinned base image.

In a clean snapshot of this tree, all 331 `SHA256SUMS` entries pass. The source
reproduction suite passes all 11 tests, and the path provisioning and compiler
hashing tests pass all 4. The runtime-only command reports both runtime bundles
matching `relay-1.1.6`, and the two-image command above succeeded.

The added diff lines, complete added or changed files, and the decoded encrypted
credential were scanned with the exported credential-detection owner. No
credential matches or private operator paths remained. No source redaction was
needed: the staging hostname redacted in 1.1.2 is absent at this commit.

## Upstream tests for the runtime source

The export publishes the runtime import closure only, so `source/` contains no
test files, as in 1.1.2. The tests for the runtime behavior added in relay 1.1.4
live upstream; at commit `0a6940f89575eab6aade7f3a1ca4eb7a2668cb4f`, each module
below is unchanged from 1.1.4 and byte-identical to its copy in `source/`, and every
named test is present. The native harnesses
(`relay/native/engine-control-harness.c`, `engine-resource-control-harness.c`, and
`engine-resources.test.c.txt`) include the `.c` files directly. These tests were
not rerun in this repository.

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

Each behavior named in the review has an upstream test; none was found missing.

### Changes in 1.1.6

The runtime source changed in 1.1.6 in the modules below. Each module is
byte-identical to its upstream copy at `0a6940f89575eab6aade7f3a1ca4eb7a2668cb4f`. The named upstream test files
were rerun at that commit for this update: 13 files, 524 tests, all passing. The
upstream CI run for that commit also passed. The `tools/customer-verify.mjs`
changes are the bundled copies of the `public-report-schema.ts` and
`relay-analysis.ts` changes; both two-image builds rebuilt the bundle from
`source/` and matched the published hash.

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

`contract/cli-version.ts`, `relay/production-release.ts`, the package manifests,
and `scripts/source-boundary.ts` change only version constants, release pins, and
closure lists; the runtime-only and two-image checks above cover them.

## Public reproduction and publication gaps

The exact native compiler distribution has no published tarball. Its pins equal
the 1.1.2 pins, which were rebuilt from a dated public Ubuntu snapshot; that
rebuild was not repeated for this update. The compiler must run at its fixed loader
path. Seven operator path fields remain `null` in published metadata;
[REPRODUCE.md](REPRODUCE.md) documents external path provisioning.

No source tag, public source commit for this update, or immutable metadata URL
was created. No published CLI version matching the singleton policy is asserted.
No live endpoint verification was attempted; the retained endpoint receipt names
D without supplying fresh attestation evidence. A customer still needs the
[connection-bound attestation check](VERIFY.md).

The [CLI proposal](releases/v1.1.6/VERIFY-PROPOSAL.md) describes a future
`counterfact relay verify` command and verified digest JSON output. No CLI feature
is implemented by this release preparation.
