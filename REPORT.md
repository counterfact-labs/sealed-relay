# Relay 1.1.2 public verification preparation

## Reproduction follow-up

The seven null locations no longer require access to the original private release
configuration or edits to inventoried metadata. `tools/reproduce.mjs` accepts
`--local-paths <file>` with exactly the seven documented local fields. It refuses
missing or extra fields and malformed locations before installation or output,
then writes effective metadata only under the new private output directory.
The six evidence references satisfy the release schema and are not opened by
the public image driver. They need not contain private production evidence.

`reproduction.json`, every `source/` file, both customer verifier bundles, all
runtime/context/image pins, and all retained compiler bytes remain unchanged.
The local metadata hash is never compared to a release pin. The compiler root is
an unavoidable exception to path independence: all five compiler ELFs embed
`/home/user/tmp/nc-7FDRlI/ld.so`, which is covered by the executable and whole-tree
hashes. The native verifier requires this path to match the supplied compiler
root. Existing native-compiler and builder audit fingerprints also include the
root, but the public driver does not compare those fingerprints to release pins.
The root can be provided using the same absolute mount path in an isolated Linux
environment; changing it in the ELF bytes would invalidate the pins.

`tools/native-compiler-packages.txt` records exact Ubuntu 24.04 amd64 package
names and versions identified from the installed package database and retained
files. `tools/native-compiler.py` assembles a fresh tree from that environment and
the Node 24.21.0 linux-x64 headers, reproducing the original interpreter rewrite,
specs contents and mode. Its checker implements the existing complete-tree hash.
Assembly from the locally installed inputs reproduced both published hashes:

```text
compilerSha256 891eaa2c6da456860d0103626390c09ee0340c69d51b4b7421b4c52fc936d11f
sysrootSha256  ff44200dda5f981950db6a65cf8e3f7a51677c96fbe1fc9e41520fee144fa035
```

**Archive reconstruction is confirmed.** On December 20, 2026, the listed packages
from the signed Ubuntu snapshot `20261109T190000Z` and the Node 24.21.0 headers
assembled into a tree matching both hashes. `x11-common` was added to the list:
it supplies the empty `/usr/include/X11` directory, which the tree hash covers.

The original 11-test suite passes, as do four additional regression tests for
path provisioning and compiler hashing. The clean-snapshot inventory passes all
306 entries. Schema validation with the supplied local paths also passes using
the unchanged release schema. A new two-image build was not run for this update;
the earlier receipt below remains evidence for restored original source only.
The staging hostname gap remains pending Arya's decision. An unchanged public
reproduction is still blocked by that redaction. The compiler must also run at its fixed loader path.

Files changed in this follow-up: `REPRODUCE.md`, `README.md`, `REPORT.md`,
`releases/v1.1.2/INPUTS.md`, `tools/reproduce.mjs`,
`tools/reproduce-paths.test.ts`, `tools/native-compiler.py`,
`tools/native-compiler.test.ts`, `tools/native-compiler-packages.txt`, and
`SHA256SUMS`.

## Earlier local image reproduction

Two independent complete builds from a clean branch snapshot reproduced the
target image after exact-hash restoration of the three original export files
and local provisioning of seven path slots:
 `sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2`.
The [reproduction receipt](releases/v1.1.2/original-export-reproduction.json) records both
OCI manifest digests, payload hashes, context hashes, and customer verifier hashes.
This receipt applies to the original source bytes and exact retained native
compiler. The public snapshot carries the redaction described below;
it does not establish anonymous availability of that compiler or authenticate a
running endpoint.

## Inputs and checks

The current source and build owners come from the immutable Step 4 public export.
Source/build-owner bytes match that export except for the explicit staging-hostname
redaction described below. The obsolete 1.1.1
`tools/source-closure.json` audit was removed instead of mislabeling it as 1.1.2;
`tools/build-owners.json` and `SHA256SUMS` describe the current published closure.
Earlier `releases/v1.1.0/` and `releases/v1.1.1/` files are unchanged.

The exact sealed bundle, signed encrypted engine, canonical encrypted credential
file, singleton trust JSON, and redacted customer verifier are in
`releases/v1.1.2/`. [INPUTS.md](releases/v1.1.2/INPUTS.md) maps every metadata group
to retained source files and lists all nine payload hashes. The local handoff
also contains a field-by-field value-to-source table, including all base layers
and configuration pins.

The helper performed two separate locked dependency installs with lifecycle
scripts disabled, rebuilt both customer verifier bundles, compiled both native
launchers and addons, verified the encrypted engine signature and identity,
and checked each staged context and inspected image against the retained pins.
Both context hashes were
`18491aed0c7190d8a9f0291b86c6591184955a198d2eb059fc9b07852723769a`.
Both OCI archive hashes also matched the retained archive, although archive hash
equality is not the image identity check. The source reproduction test suite
passed all 11 tests before this release preparation and in the final public
snapshot. The final source restoration and path provisioning blocks were executed
from the documented commands, followed by a successful two-image helper run.

Before this follow-up, the unprovisioned public snapshot was also attempted: it refused at release
configuration schema validation because seven local path values are `null`.
The first provisioned run reached image building but Buildx could not write
activity state under a read-only Docker configuration. Using a new writable
`DOCKER_CONFIG` containing no registry credentials resolved that local blocker;
the full two-image command then exited successfully.

The added diff lines and complete added or changed files were scanned with the
exported credential-detection owner, including the decoded encrypted credential.
No credential matches or private operator paths remained in that preparation. The follow-up
documents the one compiler path embedded in pinned ELF bytes. The newly introduced
staging service hostname was redacted. The exact imported build owner
`production-release-source.ts` retains a trailing blank line from the supplied
export, which produces a whitespace-check warning.

## Public reproduction and publication gaps

The supplied export introduced a staging hostname absent from both earlier tags.
To honor the public hostname restriction, it is replaced by
`REDACTED_STAGING_HOSTNAME` in the production configuration source and both customer
verifier bundles. The original runtime/context pins are preserved. The final clean public snapshot
was tested: all 11 source reproduction tests pass, but its runtime command exits
with `Runtime differs from release`. The final public snapshot cannot reproduce the original runtime or image without
restoring the original three files. INPUTS.md gives their original hashes;
REPRODUCE.md documents exact-hash local restoration. The local two-image success
above does not establish reproduction of this unchanged redacted snapshot.

The exact native compiler distribution has no supplied public tarball. The
follow-up above documents its Ubuntu package inputs and assembly, with archive
reconstruction confirmed above. Seven operator path fields remain
`null` in published metadata; [REPRODUCE.md](REPRODUCE.md) now documents external
path provisioning that needs no original private build configuration. This
preparation does not claim a complete unchanged public rebuild.

Cached `origin/main` already contains trust pages for 1.1.0 and 1.1.1. It has no
1.1.2 mapping, and a public search-index check found no matching 1.1.2 page.
No direct GitHub call was permitted, so absence everywhere public was not
established. This update adds the [1.1.2 mapping](releases/v1.1.2/TRUST.md) and
explicit links from the root documentation.

No source tag, public source commit for this update, or immutable metadata URL
was created. No published CLI version matching the singleton policy is asserted.
No live endpoint verification was attempted; the retained endpoint receipt names
D without supplying fresh attestation evidence. A customer still needs the
[connection-bound attestation check](VERIFY.md).

The [CLI proposal](releases/v1.1.2/VERIFY-PROPOSAL.md) describes a future
`counterfact relay verify` command and verified digest JSON output. No CLI feature
is implemented by this release preparation.
