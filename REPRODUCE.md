# Reproduce relay 1.1.0

Release preparation is pending. See [REPORT.md](REPORT.md) for this checkout's
status. These commands apply to the final published `v1.1.0` source snapshot;
no 1.1 image digest is claimed here yet.

Authenticate the public tag and its release mapping through the trust page.
Export a clean folder with `git archive v1.1.0 | tar -x -C /tmp/relay-v11-source`
after creating that directory. Run the following there with Node **24.21.0**
and npm **11.19.0**:

```bash
sha256sum --strict -c SHA256SUMS
node --test tools/reproduce.test.ts
node tools/reproduce.mjs --runtime-only /tmp/relay-v11-runtime-check
```

Choose new output paths outside the snapshot. The tool makes two independent
copies, installs integrity-locked dependencies with lifecycle scripts disabled,
and checks both runtime hashes against `reproduction.json`. The root and core
package manifests are trimmed; runtime/build source and the lockfile retain
their upstream bytes. No analysis algorithms or instructions are published.

For the complete image, release preparation must first publish the exact signed
ciphertexts (`sealed.json`, `engine-sealed.json`, and `model-credential.enc`) and
fill `reproduction.json.image`: build config/toolchain/compiler pins, public
verification key, ordered base layer hashes, payload hashes, decoded credential
ciphertext hash, context hash, and OCI manifest digest. The original native
compiler distribution must be available at its pinned path. Install the pinned
Docker/Buildx/BuildKit tools and cache the pinned base image and frontend. Then:

```bash
node tools/reproduce.mjs /tmp/relay-v11-release-inputs /tmp/relay-v11-image-check
```

The tool checks ciphertext hashes, compiles the native launcher, verifies the
sealed engine's signature/version pin, and builds and inspects two images.
It requires equal image/context identities and the published image digest.
Compare each `verification.json` result's `digest` with the trust page's digest
and the **verified fresh attestation's** `submods.container.image_digest` claim.
Compare OCI manifest digests, not tar file hashes or tags. Verify the attestation
with the customer CLI and the published trust policy, including its freshness
and binding to this connection; decoding a token is insufficient.

The exporter initializes 1.1 image metadata to `null`; the full-image command
refuses until these release inputs exist. Rebuilding requires public inputs and ciphertext only;
no decryption key, API key, cloud login, or signing private key is needed.
