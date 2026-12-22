# Counterfact relay 1.1.4 source

The runtime import closure and reproduction build owners are in `source/`.
Analysis algorithms and instructions are supplied only in the sealed release inputs.
The root and core package manifests are trimmed for a locked install; their scripts and private exports are omitted.

The release image is `sha256:854eb1d13e247ed17ec6ac9e39a4faa6ed17a16f0b57a99f04dad293779bccc1`.
See the [release mapping](releases/v1.1.4/TRUST.md), [reproduction instructions](REPRODUCE.md),
[verification instructions](VERIFY.md), and [local verification report](REPORT.md)
for the evidence and remaining public reproduction gaps. The encrypted inputs
are included in `releases/v1.1.4/`. The source and verifier bytes are published
unchanged from the public export, and this snapshot reproduced the release image
locally with only reproducer-owned paths supplied. The exact compiler rebuilds
from a dated public Ubuntu snapshot with both hashes matching. Earlier releases
keep their own pages under `releases/`. See the explicit gaps in REPRODUCE.md.
See [NOTICE.md](NOTICE.md) for attribution.
