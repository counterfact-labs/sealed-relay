# Counterfact relay 1.1.2 source

The runtime import closure and reproduction build owners are in `source/`.
Analysis algorithms and instructions are supplied only in the sealed release inputs.
The root and core package manifests are trimmed for a locked install; their scripts and private exports are omitted.

The release image is `sha256:71470ac666c4808843694d1b4e8748c2442d8c64d3f5215d4e853c6bedfd3ce2`.
See the [release mapping](releases/v1.1.2/TRUST.md), [reproduction instructions](REPRODUCE.md),
[verification instructions](VERIFY.md), and [local verification report](REPORT.md)
for the evidence and remaining public reproduction gaps. The encrypted inputs
are included in `releases/v1.1.2/`. The exact compiler
rebuilds from a dated public Ubuntu snapshot with both hashes matching. A new staging
hostname was redacted from the supplied source and verifier bundles. The public
snapshot cannot reproduce the original runtime or image without those original
source bytes. Reproducers supply their own local paths;
the original private configuration is unnecessary. See the explicit gaps in REPRODUCE.md.
See [NOTICE.md](NOTICE.md) for attribution.
