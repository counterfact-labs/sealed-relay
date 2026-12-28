# Counterfact relay 1.1.6 source

The runtime import closure and reproduction build owners are in `source/`.
Analysis algorithms and instructions are supplied only in the sealed release inputs.
The root and core package manifests are trimmed for a locked install; their scripts and private exports are omitted.

The release image is `sha256:c169f95ceb7fee03e239258d53b224cc41b433709ce1e97deae90c0e101e54b7`.
See the [release mapping](releases/v1.1.6/TRUST.md), [reproduction instructions](REPRODUCE.md),
[verification instructions](VERIFY.md), and [local verification report](REPORT.md)
for the evidence and remaining public reproduction gaps. The encrypted inputs
are included in `releases/v1.1.6/`. The source and verifier bytes are published
unchanged from the public export, and this snapshot reproduced the release image
locally with only reproducer-owned paths supplied. The exact compiler rebuilds
from a dated public Ubuntu snapshot with both hashes matching. Earlier releases
keep their own pages under `releases/`. See the explicit gaps in REPRODUCE.md.
See [NOTICE.md](NOTICE.md) for attribution.
