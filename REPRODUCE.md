# Reproduce relay 1.1.2

The target OCI manifest digest is
`sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2`.
The [trust page](releases/v1.1.2/TRUST.md) maps the proposed `v1.1.2` source tag
to this digest. This preparation creates no tag and publishes no remote changes.
See [REPORT.md](REPORT.md) for the local result and its limits.

## Clean source

Authenticate the reviewed public source commit and release mapping separately.
After checking out that commit, export a clean folder; the inventory checker
refuses Git metadata and any other additional files. Run with Node **24.21.0**
and npm **11.19.0**:

```bash
mkdir /tmp/relay-112-source
git archive HEAD | tar -x -C /tmp/relay-112-source
cd /tmp/relay-112-source
sha256sum --strict -c SHA256SUMS
node --test tools/reproduce.test.ts
node --test tools/reproduce-paths.test.ts tools/native-compiler.test.ts
```

Choose new output directories outside the snapshot. The tool installs
integrity-locked npm dependencies separately in two copies, with lifecycle
scripts disabled. It checks both runtime bundles, both analysis child bundles,
and both rebuilt customer verifier bundles. Leave TypeScript stripping enabled.
The source and build owners retain the release bytes except for the explicit
staging-hostname redaction below.

## Public source redaction

The supplied export introduces a staging service hostname absent from the earlier
releases. The hostname is replaced by `REDACTED_STAGING_HOSTNAME` in
`source/relay/production-config.ts` and the two customer verifier bundles.
The release runtime and context pins remain the original values. **The public
snapshot therefore cannot reproduce the release runtime or image unchanged.**
Without local source restoration, the runtime command fails with
`Runtime differs from release`. Supplying local paths as described below removes
the null-path schema failure; it does not resolve this hostname gap.

A holder of the original Step 4 export can restore the three original files in
a disposable clean snapshot. Set `RELAY_SOURCE_EXPORT` to that local export.
The following checks the exact original hashes before copying and updates only
their inventory entries. Those original files are an additional unavailable
public input; this local procedure does not close that public gap.

```bash
python3 - "$RELAY_SOURCE_EXPORT" <<'PYTHON'
from pathlib import Path
import hashlib,json,sys
original=Path(sys.argv[1])
files={
    "source/relay/production-config.ts": {
        "source": "source/relay/production-config.ts",
        "sha256": "f0842d0d5766144c92cbe09f2c5d18c9379385bcc5485c2c13c2f5c0a21fb348"
    },
    "tools/customer-verify.mjs": {
        "source": "tools/customer-verify.mjs",
        "sha256": "94bfc769758bf19f31ed3a2738c5ca906f0c97351ace1f4ef2732a2e22334742"
    },
    "releases/v1.1.2/customer-verify.mjs": {
        "source": "tools/customer-verify.mjs",
        "sha256": "94bfc769758bf19f31ed3a2738c5ca906f0c97351ace1f4ef2732a2e22334742"
    }
}
replacements={}
for target,pin in files.items():
    payload=(original/pin['source']).read_bytes()
    assert hashlib.sha256(payload).hexdigest()==pin['sha256'], 'Original export file differs'
    replacements[target]=payload
for target,payload in replacements.items():
    Path(target).write_bytes(payload)
sums=Path('SHA256SUMS')
lines=[]
for line in sums.read_text().splitlines():
    expected,name=line.split('  ',1)
    if name in replacements:
        expected=hashlib.sha256(replacements[name]).hexdigest()
    lines.append(expected+'  '+name)
sums.write_text('\n'.join(lines)+'\n')
print('Restored the three original export files; release pin values are unchanged.')
PYTHON
```

After restoring the original source files, run the runtime check:

```bash
node tools/reproduce.mjs --runtime-only /tmp/relay-112-runtime-check
```

## Complete image

The exact encrypted inputs are published beside the [release page](releases/v1.1.2/TRUST.md):
`sealed.json`, `engine-sealed.json`, and `model-credential.enc`.
Their image file hashes, decoded credential ciphertext hash, public verification
key, ordered base diff IDs, payload hashes, context hash, OCI manifest digest,
and toolchain/compiler pins are in `reproduction.json.image`.
The [input provenance](releases/v1.1.2/INPUTS.md) explains their sources.

### Reproducer-owned paths

Create a local JSON file **outside the clean snapshot**, for example
`/tmp/relay-112-paths.json`:

```json
{
  "workloadTrust": "/tmp/relay-112-evidence/workload-trust.json",
  "trustValues": "/tmp/relay-112-evidence/trust-values.json",
  "cloudConfig": "/tmp/relay-112-evidence/cloud-config.yaml",
  "startup": "/tmp/relay-112-evidence/startup.sh",
  "credential": "/tmp/relay-112-evidence/credential.json",
  "imageSigningPublicKey": "/tmp/relay-112-evidence/image-signing.pub",
  "nativeCompilerRoot": "/home/user/tmp/nc-7FDRlI"
}
```

The first six values are local **file references**, not downloaded production
evidence. The public driver does not open these six paths: they satisfy the
release schema only, so their parent directory and files need not exist.
The driver obtains the actual ciphertexts from the artifact directory and the
public key from the pinned metadata. `nativeCompilerRoot` must point to the exact
compiler tree described below. All values must be absolute paths; the compiler
root accepts only letters, digits, underscores, hyphens and directory separators.
Missing slots, unknown fields, and attempts to override release pins are refused
before dependency installation or output creation.

After restoring the three original export files, run:

```bash
node tools/reproduce.mjs releases/v1.1.2 /tmp/relay-112-image-check \
  --local-paths /tmp/relay-112-paths.json
```

The original private release configuration is no longer required. The helper
leaves `reproduction.json` and its `SHA256SUMS` entry byte-identical, including
the seven published null slots. It fills only those locations in
`<output>/local-reproduction.json` (mode `0600`) and passes that file to both
drivers. The local file's hash is never required to match a release hash. Local
evidence paths are absent from the runtime, context and OCI identity checks.

**Hashed-path exception:** `nativeCompiler.root` also occurs in two existing
audit fingerprints: `verifyNativeCompiler` hashes the complete compiler pin,
and `verifyBuilderToolchain` includes that pin. The public driver does not compare
either returned fingerprint to a release pin. More fundamentally, the five
compiler ELF executables embed `/home/user/tmp/nc-7FDRlI/ld.so` as their interpreter.
Those bytes are covered by `compilerSha256` (for `bin/gcc`) and `sysrootSha256`
(for the complete tree). The native verifier also requires that interpreter to
equal `<nativeCompilerRoot>/ld.so`. Consequently the release compiler must run
at `/home/user/tmp/nc-7FDRlI`, possibly mounted there inside a disposable Linux
environment. Choosing another root and repatching the executables changes the
required hashes. This change preserves all hashed source/compiler bytes and
release pins; it does not remove that embedded-path constraint.

### Native compiler from Ubuntu archives

**Archive reconstruction is confirmed.** On December 20, 2026, the pinned packages
were downloaded with APT signature checking from the Ubuntu snapshot
`20261109T190000Z`, extracted without installing them, and assembled with the
Node 24.21.0 headers below. Both `compilerSha256` and `sysrootSha256` matched the
release pins. There is no published release compiler tarball. The current Ubuntu
archive no longer carries several of these versions, so use that snapshot.

Use an isolated **Ubuntu 24.04 amd64** environment. The exact package names,
architectures, and versions are in
[`tools/native-compiler-packages.txt`](tools/native-compiler-packages.txt), including
version epochs. In particular:

| Inputs | Exact Ubuntu packages and versions |
| --- | --- |
| GCC driver and `collect2` | `gcc-13-x86-64-linux-gnu:amd64=13.3.0-6ubuntu2~24.04.1` |
| `cc1` | `cpp-13-x86-64-linux-gnu:amd64=13.3.0-6ubuntu2~24.04.1` |
| GCC headers, static libraries and CRT objects | `libgcc-13-dev:amd64=13.3.0-6ubuntu2~24.04.1` |
| Assembler/linker and runtime libraries | `binutils-x86-64-linux-gnu`, `libbinutils`, `libctf0`, `libsframe1`, all `amd64=2.42-4ubuntu2.10` |
| Loader, libc runtime, static libc and headers | `libc6:amd64=2.39-0ubuntu8.9`, `libc6-dev:amd64=2.39-0ubuntu8.9` |
| Kernel headers | `linux-libc-dev:amd64=6.8.0-149.149` |

The complete list also includes the other compiler runtime libraries and all
packages owning the copied headers. This includes C++, Objective-C, Clang, Python,
gawk, make, sudo and zlib headers even though the native sources do not use all
of them: the release tree hashed the entire copied `/usr/include` directory.
Installing only GCC and libc development packages is insufficient.

Configure signed Ubuntu `noble`, `noble-updates`, `noble-security` main and universe
indexes from `https://snapshot.ubuntu.com/ubuntu/20261109T190000Z/`. Do not silently use
newer packages or disable archive authentication. In the disposable environment,
download and install the exact pins (these commands require network access on
the reproducer's machine):

```bash
mapfile -t compiler_packages < <(sed '/^#/d; /^$/d' tools/native-compiler-packages.txt)
mkdir /tmp/relay-112-debs
(
  cd /tmp/relay-112-debs
  apt-get download "${compiler_packages[@]}"
)
sudo apt-get install --no-install-recommends --allow-downgrades "${compiler_packages[@]}"
```

APT authenticates package downloads using the configured signed indexes and
their package hashes. Keep the downloaded archives and those indexes for audit.
If any exact version is unavailable, stop.
Unrelated development packages can add headers and change the tree hash.

The tree also contains the `include/node` headers from the official Node
**24.21.0 linux-x64 binary distribution**, not Ubuntu's `libnode-dev`. Supply that
same distribution used for reproduction and authenticate it using the Node
release checksums. Its public distribution directory is
[Node v24.21.0](https://nodejs.org/dist/v24.21.0/).

With Python 3 and `readelf` available, assemble a **new** directory:

```bash
python3 tools/native-compiler.py prepare \
  /path/to/node-v24.21.0-linux-x64/include/node /tmp/relay-112-compiler-candidate
python3 tools/native-compiler.py check /tmp/relay-112-compiler-candidate
```

The preparation tool copies the five executables, GCC/static libc inputs, loader
and recursive ELF runtime dependencies; dereferences the GCC and full system
header trees; replaces `include/node` with the supplied Node headers; writes the
original specs file with mode `0664`; and applies the original ELF interpreter
rewrite. It never edits an existing output tree. A direct hash of the packaged
GCC executable will differ because the release patched its interpreter.

Both commands require these exact values and exit nonzero otherwise:

```text
compilerSha256 891eaa2c6da456860d0103626390c09ee0340c69d51b4b7421b4c52fc936d11f
sysrootSha256  ff44200dda5f981950db6a65cf8e3f7a51677c96fbe1fc9e41520fee144fa035
```

`compilerSha256` is SHA-256 of `bin/gcc`. `sysrootSha256` is the existing
`hashNativeToolchain` algorithm, covering the **whole compiler tree**, not just
`sysroot/`: sorted recursive directory names and regular-file names, permission
modes and content hashes, with NUL separators. Symlinks and set-ID files are
refused. Timestamps and the outer directory name are omitted, but the embedded
interpreter bytes remain covered. No release hash is adjusted after a mismatch.
After both checks pass, install or mount the tree at the fixed compiler root
above; the image driver independently verifies the tree and executable closure
before compilation. Merely matching the GCC version string is insufficient.

### Container tools

If Docker's configuration directory is read-only, set `DOCKER_CONFIG` to a new
writable directory with an empty `config.json` containing `{}`. This provides
local Buildx state without copying registry credentials. Use the same local
Docker socket and pinned default builder.

Install the exact pinned Docker Engine, Buildx, and BuildKit versions, and cache
the pinned base image and Dockerfile frontend before running.

The command uses the default Docker builder, disables build networking and cache reuse, and uses
`--pull=false`, `--provenance=false`, and `--sbom=false`. It compiles the native
launcher and addon from source, verifies the signed engine and version pin,
stages the public runtime and ciphertexts, and checks context and payload hashes.
It builds and inspects two images and requires both OCI manifest digests and
context hashes to equal the published pins. `verification.json` records results.

Compare OCI manifest digests, rather than archive hashes or mutable tags. A local
image rebuild does not authenticate the current production connection. Follow
[VERIFY.md](VERIFY.md) to verify fresh, connection-bound attestation separately.
No decryption key, model API key, cloud login, or signing private key is needed.
