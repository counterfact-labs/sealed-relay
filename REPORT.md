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
