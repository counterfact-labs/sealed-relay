# Relay 1.1.4 public verification preparation

## Local image reproduction

Two independent complete builds from a clean snapshot of this unchanged public
tree reproduced the target image
`sha256:854eb1d13e247ed17ec6ac9e39a4faa6ed17a16f0b57a99f04dad293779bccc1`.
Only the seven reproducer-owned path slots were supplied, through
`--local-paths`; no source file was restored or edited. Both context hashes were
`bb13296beddbd6d8a28091331f1496944b873b0ffa1683098a87c58bc08ff52f`. Both OCI archive hashes also matched the retained archive, although
archive hash equality is not the image identity check. Both rebuilt customer
verifier bundles hashed to `ee801e83a0ad62588ae825b30e9891e81ed917c616e3d6565a75b234719586ca`, equal to the published
`tools/customer-verify.mjs` and `releases/v1.1.4/customer-verify.mjs`. The
[reproduction receipt](releases/v1.1.4/reproduction-result.json) records both
OCI manifest digests, payload hashes, context hashes, and customer verifier hashes.
The two-image command took 51 seconds locally with the exact retained native
compiler at its fixed root and a new writable `DOCKER_CONFIG` containing no
registry credentials. A local image rebuild does not authenticate a running endpoint.

## Inputs and checks

The current source and build owners come from `export-v11.sh` run at upstream commit
`e1eec08de6f82ee828e43a8c1a56731fd479e068`. The export performed its own locked dependency install, test run and
two standalone runtime rebuilds, which matched the upstream runtime byte for byte.
Every `source/` file, the licenses and notices, and the customer verifier equal
that export. In `tools/`, the exported `reproduce.mjs` was byte-identical to the
1.1.2 original export, so the reviewed 1.1.2 `--local-paths` follow-up is kept; the
1.1.2 compiler and path tools and their tests remain. The export's
`tools/source-closure.json` audit is not published, matching 1.1.2;
`tools/build-owners.json` and `SHA256SUMS` describe the current published closure.
Earlier `releases/` directories are unchanged.

The exact sealed bundle, signed encrypted engine, canonical encrypted credential
file, singleton trust JSON, and customer verifier are in `releases/v1.1.4/`.
[INPUTS.md](releases/v1.1.4/INPUTS.md) maps every metadata group to retained
source files and lists all nine payload hashes. The local handoff also contains a
field-by-field value-to-source table, including all base layers and configuration pins.

In a clean snapshot of this tree, all 322 `SHA256SUMS` entries pass. The source
reproduction suite passes all 11 tests, and the path provisioning and compiler
hashing tests pass all 4. The runtime-only command reports both runtime bundles
matching `relay-1.1.4`, and the two-image command above succeeded.

The added diff lines, complete added or changed files, and the decoded encrypted
credential were scanned with the exported credential-detection owner. No
credential matches or private operator paths remained. No source redaction was
needed: the staging hostname redacted in 1.1.2 is absent at this commit.

## Upstream tests for the runtime source

The export publishes the runtime import closure only, so `source/` contains no
test files, as in 1.1.2. The tests for the runtime behavior added in this update
live upstream at commit `e1eec08de6f82ee828e43a8c1a56731fd479e068`, where each
module below is byte-identical to its copy in `source/`. The native harnesses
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

The [CLI proposal](releases/v1.1.4/VERIFY-PROPOSAL.md) describes a future
`counterfact relay verify` command and verified digest JSON output. No CLI feature
is implemented by this release preparation.
