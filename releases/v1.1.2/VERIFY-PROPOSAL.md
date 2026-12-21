# Proposed customer verification command

Add `counterfact relay verify` using the existing channel and challenged health
verification path. It should authenticate fresh Google evidence bound to the
TLS connection, require an image admitted by the CLI's reviewed trust policy,
and compare that verified image digest with the authenticated release mapping.
It should fail with a nonzero exit status on any verification failure or unknown
mapping and never fall back to a digest reported without authenticated evidence.

On success, print the relay version, verified OCI manifest digest, Confidential
Space version, hardware, verification time, and immutable source/trust links.
`--json` should expose those same verified values with a schema version and an
explicit verification result. Any existing command that adds a digest to JSON
should use the authenticated claim and identify the time it was verified.

The command verifies the current connection. Image reproduction remains a
separate check, with its own result and public input availability. Cover valid
evidence, wrong digests, expired or replayed evidence, socket-binding mismatch,
and missing release mappings before shipping. This document proposes behavior;
this release update adds no CLI command.
