# Counterfact relay 1.1.7 source

The runtime import closure and reproduction build owners are in `source/`.
Analysis algorithms and instructions are supplied only in the sealed release inputs.
The root and core package manifests are trimmed for a locked install; their scripts and private exports are omitted.

The release image is `sha256:a7599dbe0f04efc5eb1571d2ffde88cd64053a6a14e8d39077a733c656b22fed`.
See the [release mapping](releases/v1.1.7/TRUST.md), [reproduction instructions](REPRODUCE.md),
[verification instructions](VERIFY.md), and [local verification report](REPORT.md)
for the evidence and remaining public reproduction gaps. The encrypted inputs
are included in `releases/v1.1.7/`. The source and verifier bytes are published
unchanged from the public export, and this snapshot reproduced the release image
locally with only reproducer-owned paths supplied. The exact compiler rebuilds
from a dated public Ubuntu snapshot with both hashes matching. Earlier releases
keep their own pages under `releases/`. See the explicit gaps in REPRODUCE.md.
Relay 1.1.6 ran in production from December 28 to December 29, 2026. Its verification inputs are not published because its customer verifier disabled TLS certificate validation. Relay 1.1.7 replaced it on December 29, 2026 at 00:27 UTC. Relay 1.1.5 was built but never deployed.

The 1.1.7 verifier validates the attested TLS certificate, pins that certificate
as its CA, and keeps TLS certificate validation enabled. Its bundle contains no zod.
See [NOTICE.md](NOTICE.md) for attribution.
