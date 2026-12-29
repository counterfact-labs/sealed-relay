# Verify relay 1.1.7

The release's expected image digest is
`sha256:a7599dbe0f04efc5eb1571d2ffde88cd64053a6a14e8d39077a733c656b22fed`.
The [trust page](releases/v1.1.7/TRUST.md) supplies the tag-to-digest mapping and
[production.json](releases/v1.1.7/production.json) supplies the singleton trust
policy for Confidential Space **261200** and Intel TDX. Authenticate the public
source commit and mapping before using either. The proposed `v1.1.7` tag has not
been created by this preparation.

For source and image reproduction, follow [REPRODUCE.md](REPRODUCE.md).
[REPORT.md](REPORT.md) distinguishes the local result from remaining public
input gaps. `SHA256SUMS` detects file changes; it does not authenticate the publisher.

## Verify a running endpoint

Use [customer-verify.mjs](releases/v1.1.7/customer-verify.mjs), also published at
`tools/customer-verify.mjs`. It delegates evidence authentication to the installed
CLI and requires that CLI's installed trust to equal the published policy.
The published bundle is built from engine source `b70e63280debae0659344551afce1be3f634700b`.
That source and the runtime source have identical verifier source, and the bundle
equals both local rebuilds. The source and bundle
hashes are recorded in [INPUTS.md](releases/v1.1.7/INPUTS.md). It has not been
live-validated for this publication.
A CLI that still trusts both old and replacement images will fail that equality
check. CLI 0.4.18 (`@counterfact-labs/cli@0.4.18`) is the published CLI whose
installed trust names only the 1.1.7 image. Supply `CLI_ROOT` and `CLI_VERSION`
for that CLI or another with the exact reviewed policy; do not edit an installed
CLI's policy to make the comparison pass.

After this release page and adjacent JSON have been published, set `TRUST_PAGE`
to the raw page URL at the immutable metadata commit you authenticated. The
page and its JSON must share that commit. Choose a new receipt path:

```bash
node tools/customer-verify.mjs \
  --cli-root "$CLI_ROOT" --cli-version "$CLI_VERSION" \
  --trust-page "$TRUST_PAGE" --public-tag v1.1.7 \
  --endpoint https://relay.counterfactlabs.com:8443 \
  --relay-version relay-1.1.7 \
  --digest sha256:a7599dbe0f04efc5eb1571d2ffde88cd64053a6a14e8d39077a733c656b22fed \
  --rollback-digest sha256:a7599dbe0f04efc5eb1571d2ffde88cd64053a6a14e8d39077a733c656b22fed \
  --output /tmp/relay-117-attestation.json
```

The existing verifier requires a rollback argument. This singleton policy admits
only D, so both digest arguments are D; no older image is admitted as rollback.
Production is the default environment. This policy contains only the production
subject and does not authorize a staging connection.

Before sending challenged health, the verifier fetches the published TLS identity
through the CLI, authenticates its attestation, and uses the attested certificate
as the CA with `rejectUnauthorized: true`. It also checks the exact peer leaf
certificate on the health socket. The standalone bundle contains no zod.

The verifier authenticates Google's certificate chain and token signature,
times, audience, fresh challenge, and TLS socket binding through the CLI. Both
channel and challenged health evidence must identify D and the production
subject. The challenged health request requires `channelBound: true` and binds
the health socket's exporter into the signed evidence, preventing acceptance of
a response forwarded from a different socket. It also requires rejection under
a deliberately wrong digest. Decoding a JWT alone is insufficient.

A successful receipt records the verified image digest, release identity,
verification time, trust-page hash, and authenticated filesystem evidence.
No live endpoint verification was performed for this preparation. The retained
endpoint receipt names D but does not itself include fresh attestation evidence.
