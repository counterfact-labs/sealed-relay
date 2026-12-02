# Relay 1.1.1 verification

The analysis algorithm ships sealed and is the only part of the relay that is not open. The public source includes the relay runtime, attestation verifier, native confinement code, and image build code. The encrypted analysis engine is an input to image reproduction. Reproducing the image does not require decrypting the engine or obtaining a model API key.

The image is built with the mount-only engine profile (`engineMountOnly: true` in the release configuration and build record), because the Confidential Space 260800 kernel does not provide Landlock. The analysis engine runs in its own mount namespace with a minimal read-only root, under a seccomp filter that allows only read-only file opens and refuses new mounts, namespaces, and program execution, and inside its own cgroup memory limit. The confinement code is public under `source/relay/native/`.

## Release identities

| Item | Value |
| --- | --- |
| Public source tag | [`v1.1.1`](https://github.com/counterfact-labs/sealed-relay/tree/v1.1.1) |
| Full public source commit | `228adae8fa11351320e0bf3b16793c682f37c833` |
| Upstream source commit recorded by the export | `af23536426511ca1f97178723cbd495360a568fc` |
| Relay version | `relay-1.1.1` |
| Image digest, D | `sha256:dc5b8a7ada6827b4914acb922afe141fac18cc51ae7c5a8fa8cf5be1065f02cf` |
| Image repository | `us-central1-docker.pkg.dev/hosted-web-504419/relay/runtime` |
| Retained relay 1.1.0 image digest | `sha256:407b717e91f0d001bbb614801dd06ada26c8fdeb2d10bdf07bb911636e5ef1f4` |
| Signed bundle version | `2026-12-02.1` |

The publication record reports two independent builds with D and context SHA-256 `70a9ba73091f68052dd5ad6aba5a1942f31bf17d1771075a24b4356794c016f4`. These are build results, not evidence that the production endpoint is running that image. A customer establishes the endpoint's identity through fresh attestation.

The client policy is [production.json](production.json), copied byte for byte from the CLI 0.3.3 dual-release trust file. It admits the two image digests above and retains both subjects below. Relay 1.0.1 is no longer trusted. The [customer verifier](customer-verify.mjs) compares this policy with the installed CLI's policy before connecting, then requires the selected image digest on both the channel and challenged health evidence.

## Required attestation

Authenticate Google's certificate chain and token signature against the root in `production.json` before interpreting claims. The verifier must check the issuer, expected audience, fresh nonces, validity times, and connection binding. Decoding a JWT or inspecting a VM's metadata does not authenticate the running workload.

| Authenticated claim or trust constraint | Required value |
| --- | --- |
| Issuer | `https://confidentialcomputing.googleapis.com` |
| Hardware, `hwmodel` | Intel TDX, `GCP_INTEL_TDX` |
| Software, `swname` | `CONFIDENTIAL_SPACE` |
| Software version, `swversion` | Exactly `["260800"]` |
| Confidential Space support attributes | Exactly `STABLE` and `USABLE`, with no other value |
| Secure Boot, `secboot` | `true` |
| Debug state, `dbgstat` | `disabled-since-boot` |
| OEM, `oemid` | `11129` |
| Memory monitoring | `submods.confidential_space.monitoring_enabled.memory` is `false` |
| Container image, `submods.container.image_digest` | D for relay 1.1.1 |
| Runtime service account | `relay-runtime@hosted-web-504419.iam.gserviceaccount.com` |
| Image signature algorithm | `RSASSA_PSS_SHA256` |
| Trusted image signer, DER SPKI SHA-256 | `47caa7c1d5184e83548e604e4d74e20ffa3d4682031abfe826267a96e15f7fda` |
| Google Confidential Space root certificate, DER SHA-256 | `148b293821bb0c6a317f413c8ba475814091cb22d49b9e3c94198db8e8f86c39` |
| Channel audience | `https://relay.counterfactlabs.com` |
| Health audience | `counterfact-relay-health` |

The accepted production subject is `https://www.googleapis.com/compute/v1/projects/hosted-web-504419/zones/us-central1-a/instances/relay-vm`. The accepted staging subject is `https://www.googleapis.com/compute/v1/projects/hosted-web-504419/zones/us-central1-a/instances/relay-staging-vm`. Released client trust retains both subjects so the same image can verify itself on staging. The subject allow-list is separate from the operational key policy that controls decryption.

The selected host is `c3-standard-4` with TDX and host image `projects/confidential-space-images/global/images/confidential-space-260800`. The supplied trust values do not include a separately published PCR, MRTD, or RTMR measurement table, so none is asserted here. Record any per-image measurements only from authenticated attestation for D. The read-only root and tmpfs state are workload evidence bound into attestation, rather than native Google mount claims.

## Image reproduction

Use Linux amd64 and the following pinned tools and inputs. The source tag predates image publication and remains unchanged. Its `reproduction.json.image` is `null`, so the tag's complete-image helper refuses to run without additional release metadata.

| Input | Pin |
| --- | --- |
| Node | `24.21.0` |
| npm | `11.19.0` |
| esbuild, installed through the source lockfile | `0.28.2` |
| Docker Engine | `29.9.3`, Git commit `70efc0e` |
| Buildx | `v0.38.1` |
| BuildKit | `v0.34.2`, default Docker driver and endpoint |
| Platform | `linux/amd64` |
| Source timestamp, `SOURCE_DATE_EPOCH` | `1796190534` |
| Base image | `gcr.io/distroless/nodejs24-debian13@sha256:c23cc7262662efd642cd9c9d61783d10f600321f7bafdd37c8a82365ffaa2aa6` |
| Dockerfile frontend | `docker/dockerfile@sha256:4edf897a3ffa55b89f906fc8cc78afdb3f1834cc9c7083565e611a8a7d5fe99e` |
| Native compiler version | `gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0` |
| Native compiler executable SHA-256 | `89ee40e86e730e6e02e7236e7ac6b90881bd2eab42b85074bcf69a67c4fcd40d` |
| Complete native compiler directory SHA-256 | `1017292a219133862f008e3891ad9a218c4a45d8e6b64a7eaee78f6d8e12adfa` |

The commands below rebuild the JavaScript runtime and check the analysis child against the public source, then reconstruct the image using the published native binaries and encrypted inputs. The native source is public, but these commands retain the native binaries from D. A complete rebuild of those binaries from source additionally needs the exact compiler distribution and completed image metadata; no public download for those inputs is supplied here. Image reconstruction therefore does not establish that the native binaries match their source.

Run in a new directory with the pinned Node and npm versions. Export the immutable tag into a clean source directory because its inventory checker refuses extra files, including Git metadata. The runtime tool creates two independent dependency installs with lifecycle scripts disabled and checks both the runtime and analysis child hashes. Keep its output outside the source directory.

```bash
set -euo pipefail
git clone --branch v1.1.1 --single-branch https://github.com/counterfact-labs/sealed-relay.git relay-tag
test "$(git -C relay-tag rev-parse HEAD)" = 228adae8fa11351320e0bf3b16793c682f37c833
mkdir relay-source
git -C relay-tag archive v1.1.1 | tar -x -C relay-source
(cd relay-source && sha256sum --strict -c SHA256SUMS)
node --test relay-source/tools/reproduce.test.ts
node relay-source/tools/reproduce.mjs --runtime-only "$PWD/runtime-check"
```

For this release, anyone can run the runtime check above against the public source. The full image rebuild below also needs the encrypted release inputs from the image at D, and the image repository does not yet allow anonymous downloads. Counterfact will publish those encrypted inputs after the 1.1 launch. Until then, customers verify the running relay through attestation, as described below, which proves that it runs the image at D published with this source tag.

Obtain the exact release inputs from the image at D, without starting the container. The sealed bundle, sealed engine, and model credential file remain encrypted. The hash of the base64 credential file differs from the hash of its decoded ciphertext, which is `17740dbf93d010a5cb45562adb2486d10a74b858cd64848d58b6316bd7384497`. No plaintext credential is needed for these steps.

```bash
RELAY_IMAGE=us-central1-docker.pkg.dev/hosted-web-504419/relay/runtime@sha256:dc5b8a7ada6827b4914acb922afe141fac18cc51ae7c5a8fa8cf5be1065f02cf
docker pull --platform linux/amd64 "$RELAY_IMAGE"
mkdir release-inputs
RELAY_CONTAINER=$(docker create --platform linux/amd64 "$RELAY_IMAGE")
trap 'docker rm "$RELAY_CONTAINER" >/dev/null' EXIT
docker cp "$RELAY_CONTAINER:/app/runtime.mjs" release-inputs/runtime.mjs
docker cp "$RELAY_CONTAINER:/app/release.pub" release-inputs/release.pub
docker cp "$RELAY_CONTAINER:/app/lock-root" release-inputs/lock-root
docker cp "$RELAY_CONTAINER:/app/engine-resources.json" release-inputs/engine-resources.json
docker cp "$RELAY_CONTAINER:/nodejs/engine-bootstrap.mjs" release-inputs/engine-bootstrap.mjs
docker cp "$RELAY_CONTAINER:/nodejs/engine-channel.node" release-inputs/engine-channel.node
docker cp "$RELAY_CONTAINER:/opt/counterfact/bundle/sealed.json" release-inputs/sealed.json
docker cp "$RELAY_CONTAINER:/opt/counterfact/bundle/engine-sealed.json" release-inputs/engine-sealed.json
docker cp "$RELAY_CONTAINER:/opt/counterfact/relay/model-credential.enc" release-inputs/model-credential.enc
docker rm "$RELAY_CONTAINER" >/dev/null
trap - EXIT
(cd release-inputs && sha256sum --strict -c <<'SHA256'
f87e41aef48e51bc89ccd259b6bbfcaf2edfabbf025b38ae8ba256bbac2a5184  runtime.mjs
a613ceeda4217fe8525954b5bfa02bfe9d3972c08fe2c613e52bf9446f66d244  release.pub
781cb3785cfa893d268ec4fbdda243e57bd95b7afdce98a47a89589ad5dcfa4f  lock-root
6f7217b1e2a0076f070acfe792a0b27ff2b5eab2b84fbed6f38706660e2ae31e  engine-resources.json
d1957a8ff1911c4b0b9d317ebd2aedbf97e55786870014aba8c173503bb3c37b  engine-bootstrap.mjs
65e7c986870753ddb405f154c4f0cf094f6a55250f8f4fac2ddecdb7d5389830  engine-channel.node
23b50645f09885d9cfd073905307e813303617ec20c96c8899849999ad25c50f  sealed.json
d06da87e63a97dc601d0c1a7ee6029c30f35d1284874d87f897c677d1582a755  engine-sealed.json
212472b991419b50b1db8bf60b0171895dc18ac1b6d2e78369ed5e5a0b374077  model-credential.enc
SHA256
)
cmp runtime-check/first-context/runtime.mjs release-inputs/runtime.mjs
cmp runtime-check/second-context/runtime.mjs release-inputs/runtime.mjs
```

The sealed engine is pinned to engine version `relay-1.1.1`, core version `0.8.3`, ABI `2`, protocol `2`, and spawner contract `2`. Its logic commit is `01ca3cd665b2641a8794d36f1b187f097ab7e21a`, program SHA-256 is `ef1a98607f819a80e0e5cc20a5c13dec18e3bad11a18e6caf7fcb083536fe2ba`, closure SHA-256 is `e6eafa89a961b425ac1dcd114f76e4271847e30be1161ae4b1a82eb81f6e9a10`, and artifact SHA-256 is `734bbcd1b3e282a611115950bc988d357de70530c64deab25b82b0d4b7a1729b`. The artifact identity is distinct from the serialized `engine-sealed.json` file hash above. The engine's key policy pins workload policy SHA-256 `d29061a6e6e847436d21a21d2b8f23c4ce3aae36f3f734cb6cafae0552bdd2be`, hardware `GCP_INTEL_TDX`, and wrapping key `projects/hosted-web-504419/locations/us-central1/keyRings/relay-ring/cryptoKeys/relay-bundle`.

Cache the pinned base image and frontend, then build two fresh contexts with the public engine Dockerfile. The contexts contain the encrypted engine alongside the sealed bundle and encrypted model credential. The build uses the source timestamp and disables build networking, cache reuse, provenance, and SBOM output. Compare OCI manifest digests with D rather than comparing archive hashes or mutable tags.

```bash
RELAY_BASE=gcr.io/distroless/nodejs24-debian13@sha256:c23cc7262662efd642cd9c9d61783d10f600321f7bafdd37c8a82365ffaa2aa6
RELAY_FRONTEND=docker/dockerfile@sha256:4edf897a3ffa55b89f906fc8cc78afdb3f1834cc9c7083565e611a8a7d5fe99e
docker pull --platform linux/amd64 "$RELAY_BASE"
docker pull --platform linux/amd64 "$RELAY_FRONTEND"
for RELAY_BUILD in first second; do
  mkdir "image-$RELAY_BUILD"
  cp release-inputs/* "image-$RELAY_BUILD/"
  cp "runtime-check/$RELAY_BUILD-context/runtime.mjs" "image-$RELAY_BUILD/runtime.mjs"
  cp relay-source/source/relay/engine.Dockerfile "image-$RELAY_BUILD/Dockerfile"
  cp relay-source/source/relay/.dockerignore "image-$RELAY_BUILD/.dockerignore"
  docker buildx build --builder default --platform linux/amd64 \
    --network=none --pull=false --no-cache --provenance=false --sbom=false \
    --build-arg "BASE_IMAGE=$RELAY_BASE" \
    --build-arg "BUILDKIT_SYNTAX=$RELAY_FRONTEND" \
    --build-arg SOURCE_DATE_EPOCH=1796190534 \
    --output "type=oci,dest=$RELAY_BUILD.tar,rewrite-timestamp=true,compression=gzip,force-compression=true" \
    --file "image-$RELAY_BUILD/Dockerfile" "image-$RELAY_BUILD"
done
python3 - <<'PY'
import hashlib
import json
import tarfile

expected = 'sha256:dc5b8a7ada6827b4914acb922afe141fac18cc51ae7c5a8fa8cf5be1065f02cf'
for name in ('first', 'second'):
    with tarfile.open(name + '.tar') as archive:
        index = json.load(archive.extractfile('index.json'))
        while 'manifests' in index:
            assert len(index['manifests']) == 1, 'Unexpected manifest inventory'
            descriptor = index['manifests'][0]
            digest = descriptor['digest']
            payload = archive.extractfile('blobs/' + digest.replace(':', '/')).read()
            assert 'sha256:' + hashlib.sha256(payload).hexdigest() == digest
            index = json.loads(payload)
        assert digest == expected, (name, digest)
        assert 'config' in index and 'layers' in index, 'Expected an image manifest'
        print(name + ': ' + digest)
PY
```

## Customer attestation check

Install the published CLI 0.3.3 into a fresh directory and download the verifier beside this page. The trust-page URL returns raw Markdown so the verifier can resolve the adjacent JSON policy. Run the following after CLI 0.3.3 and these files have been published. The command creates a new receipt and refuses to overwrite an existing one.

```bash
mkdir relay-customer
cd relay-customer
npm install --ignore-scripts --no-audit --no-fund @counterfact-labs/cli@0.3.3
curl --fail --show-error --silent \
  https://raw.githubusercontent.com/counterfact-labs/sealed-relay/main/releases/v1.1.1/customer-verify.mjs \
  --output customer-verify.mjs
node customer-verify.mjs \
  --cli-root "$PWD/node_modules/@counterfact-labs/cli" \
  --cli-version 0.3.3 \
  --public-tag v1.1.1 \
  --relay-version relay-1.1.1 \
  --trust-page https://raw.githubusercontent.com/counterfact-labs/sealed-relay/main/releases/v1.1.1/TRUST.md \
  --endpoint https://relay.counterfactlabs.com:8443 \
  --digest sha256:dc5b8a7ada6827b4914acb922afe141fac18cc51ae7c5a8fa8cf5be1065f02cf \
  --rollback-digest sha256:407b717e91f0d001bbb614801dd06ada26c8fdeb2d10bdf07bb911636e5ef1f4 \
  --output verification.json
```

The verifier requires the installed package to be CLI 0.3.3 and the published policy to equal its installed trust. It authenticates the TLS channel through the CLI, requires D, and requests health with a fresh 32-byte random challenge. The health verification binds the challenge, boot ID, release metadata, and filesystem state into Google's authenticated evidence, then checks the same evidence with a deliberately wrong digest and requires rejection. Certificate-chain validation, token times, audiences, and nonces remain checks of the installed CLI verifier. With the staging endpoint, the optional `--environment staging` selects the staging subject for both channel and health verification; the default is `production`.

A successful receipt records `authenticated`, `tlsChannelVerified`, `wrongDigestRejected`, and `readOnlyRootFilesystem` as `true`, with `tmpFilesystemType` equal to `tmpfs` and `imageDigest` equal to D. Root mount state is authenticated workload evidence; the receipt does not independently measure every native confinement property. Keep the receipt's verification time and trust-page hash with the result, since the page alone cannot establish the identity of a later connection.
