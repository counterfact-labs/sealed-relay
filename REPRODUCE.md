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
`Runtime differs from release`; the full
command first refuses the seven `null` path fields. Neither is a complete public
reproduction result.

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

**Public reproduction gap:** the original native compiler distribution has no
supplied public download. Its compiler executable and complete directory must
match the published hashes, including executable interpreter paths. A replacement
GCC with the same version string is insufficient. The compiler's original local
root and six production-evidence paths are private operator paths, so those
seven fields are explicitly `null`. An unchanged public snapshot's full-image
command refuses them at release-config schema validation, after the first locked
install and customer verifier rebuild. No image is produced by that attempt.
Restoring the path fields alone still leaves the source hostname gap.

After restoring the three original export files, and with the exact compiler
already available, provision those local path slots in the same disposable
export using the retained original release configuration. Set `RELAY_BUILD_CONFIG`
to that local JSON file. The original configuration is not published; it is an
additional required local input for this procedure. The following preparation
refuses any changed pin or configuration field; it fills only the seven redacted
path slots and refreshes only the inventory entry for `reproduction.json`.
Keep the reviewed original snapshot and its inventory separately.

If Docker's configuration directory is read-only, set `DOCKER_CONFIG` to a new
writable directory with an empty `config.json` containing `{}`. This provides
local Buildx state without copying registry credentials. Use the same local
Docker socket and pinned default builder.

Install the exact pinned Docker Engine, Buildx, and BuildKit versions, and cache
the pinned base image and Dockerfile frontend before running.

```bash
python3 - "$RELAY_BUILD_CONFIG" <<'PYTHON'
from pathlib import Path
import hashlib,json,sys
root=Path.cwd()
record=json.loads((root/'reproduction.json').read_text())
local=json.loads(Path(sys.argv[1]).read_text())
def provision(public,actual):
 if isinstance(public,dict):
  assert isinstance(actual,dict) and public.keys()==actual.keys(), 'Config fields differ'
  for key,value in public.items():
   if value is None:
    assert key in ('path','root') and isinstance(actual[key],str), 'Not a local path'
    public[key]=actual[key]
   else:
    provision(value,actual[key])
 else:
  assert public==actual, 'A pinned build value differs'
provision(record['image']['config'],local)
metadata=(json.dumps(record,indent=2)+'\n').encode()
(root/'reproduction.json').write_bytes(metadata)
sums=root/'SHA256SUMS'
lines=sums.read_text().splitlines()
assert sum(line.endswith('  reproduction.json') for line in lines)==1
sums.write_text('\n'.join(hashlib.sha256(metadata).hexdigest()+'  reproduction.json' if line.endswith('  reproduction.json') else line for line in lines)+'\n')
print('Provisioned local path slots; all published build pins are unchanged.')
PYTHON
node tools/reproduce.mjs releases/v1.1.2 /tmp/relay-112-image-check
```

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
