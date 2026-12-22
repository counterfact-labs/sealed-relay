# Counterfact relay 1.1.3 source

The runtime import closure and reproduction build owners are in `source/`.
Analysis algorithms and instructions are supplied only in the sealed release inputs.
The root and core package manifests are trimmed for a locked install; their scripts and private exports are omitted.

The release image is `sha256:118accaf64879512bbb98db75e5e7b7f7975fa8e4cda19c434b30254a58d0976`.
See the [release mapping](releases/v1.1.3/TRUST.md), [reproduction instructions](REPRODUCE.md),
[verification instructions](VERIFY.md), and [local verification report](REPORT.md)
for the evidence and remaining public reproduction gaps. The encrypted inputs
are included in `releases/v1.1.3/`. The source and verifier bytes are published
unchanged from the public export, and this snapshot reproduced the release image
locally with only reproducer-owned paths supplied. The exact compiler rebuilds
from a dated public Ubuntu snapshot with both hashes matching. Earlier releases
keep their own pages under `releases/`. See the explicit gaps in REPRODUCE.md.
See [NOTICE.md](NOTICE.md) for attribution.
