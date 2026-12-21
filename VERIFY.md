# Verify relay 1.1.2

The release's expected image digest is
`sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2`.
The [trust page](releases/v1.1.2/TRUST.md) supplies the tag-to-digest mapping and
[production.json](releases/v1.1.2/production.json) supplies the singleton trust
policy for Confidential Space **261200** and Intel TDX. Authenticate the public
source commit and mapping before using either. The proposed `v1.1.2` tag has not
been created by this preparation.

For source and image reproduction, follow [REPRODUCE.md](REPRODUCE.md).
[REPORT.md](REPORT.md) distinguishes the local result from remaining public
input gaps. `SHA256SUMS` detects file changes; it does not authenticate the publisher.

## Verify a running endpoint

Use [customer-verify.mjs](releases/v1.1.2/customer-verify.mjs), also published at
`tools/customer-verify.mjs`. It delegates evidence authentication to the installed
CLI and requires that CLI's installed trust to equal the published policy.
The published customer verifier bundle carries the same source hostname redaction
and has not been live-validated here. It is not byte-identical to the original
export; the local source restoration procedure is in REPRODUCE.md.
A CLI that still trusts both old and replacement images will fail that equality
check. No matching published CLI version is asserted here. Supply `CLI_ROOT`
and `CLI_VERSION` for a CLI with the exact reviewed policy; do not edit an
installed CLI's policy to make the comparison pass.

After this release page and adjacent JSON have been published, set `TRUST_PAGE`
to the raw page URL at the immutable metadata commit you authenticated. The
page and its JSON must share that commit. Choose a new receipt path:

```bash
node tools/customer-verify.mjs \
  --cli-root "$CLI_ROOT" --cli-version "$CLI_VERSION" \
  --trust-page "$TRUST_PAGE" --public-tag v1.1.2 \
  --endpoint https://relay.counterfactlabs.com:8443 \
  --relay-version relay-1.1.2 \
  --digest sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2 \
  --rollback-digest sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2 \
  --output /tmp/relay-112-attestation.json
```

The existing verifier requires a rollback argument. This singleton policy admits
only D, so both digest arguments are D; no older image is admitted as rollback.
Production is the default environment. This policy contains only the production
subject and does not authorize a staging connection.

The verifier authenticates Google's certificate chain and token signature,
times, audience, fresh challenge, and TLS socket binding through the CLI. Both
channel and challenged health evidence must identify D and the production
subject. The challenged health request requires `channelBound: true` and binds
the health socket's exporter into the signed evidence, preventing acceptance of
a response forwarded from a different socket. It also requires rejection under
a deliberately wrong digest. Decoding a JWT alone is insufficient.

A successful receipt records the verified image digest, release identity,
verification time, trust-page hash, and authenticated filesystem evidence.
No live endpoint or cloud call was performed for this preparation. The retained
endpoint receipt names D but does not itself include fresh attestation evidence.
