---
title: Run local lifecycle scenarios
last-verified: 2026-09-20
---

**Experimental — scenario evidence, not a source of truth or product certification.**
Use this tool for isolated tokenization rules, expected rejections, time boundaries,
and state assertions before deployment. Do not use it to approve arbitrary product
requirements, check live eligibility, or replace transaction simulation, signing,
integration tests, or an independent review of the expected outcomes.

Run `bb dev tools call get_lifecycle_capabilities` (or MCP `get_lifecycle_capabilities`)
to inspect current reference coverage per standard, and `get_lifecycle_template` to fetch
a synthetic reference scenario without installing a runner. This is a bounded local module
tool, not an all-products lifecycle verifier.

When adapting a template for a real design, adapt actors, messages, actions, and
assertions together and independently check that assertions express the user's
requirements. Editing any part makes the scenario `caller-authored`; `shipped-reference`
does not transfer to similar products.

Build `bitbadges-lifecycle` from the matching chain revision using the chain
repository's lifecycle runbook and set `BITBADGES_LIFECYCLE_RUNNER` to the binary
path (no signing, API key, external RPC, or funded wallet is needed). The runner is
never downloaded or executed from a scenario-provided path, and public CLI/MCP
operations do not accept arbitrary executable paths or flags.

Module execution does not test transaction signatures, ante-handler fees/sequences,
or block hooks; coin transfers may include module protocol fees distinct from gas
fees. Requesting IBC, claims, plugins, indexing, or external services—or an unknown
chain revision—produces `unverified` even when all module assertions pass. A
violation takes precedence over missing coverage, and errors mean no trustworthy
report was produced. Even a satisfied reference is not evidence that a different
artifact, deployed collection, or intent is correct.

`sourceVerified` means a revision was reported consistently, not binary attestation:
install the runner from a trusted checkout and retain its binary hash. Runner
revision and reference revision are reported separately—a different runner can execute
the same scenario, but that is not a replay of the pinned reference environment.

From the SDK package, manually replay every shipped reference against the runner:

```sh
BITBADGES_LIFECYCLE_RUNNER=/absolute/path/bitbadges-lifecycle bun scripts/check-lifecycle-references.ts
```

This explicit integration command is not an automatic evaluation workflow. To
refresh snapshots, review chain scenario changes at a new immutable revision,
copy parsed scenarios and source hashes into `src/builder/lifecycle-fixtures.json`,
update the coverage descriptions, and replay all references. Never update only
the revision or bless changed expectations without reviewing them.

The runner accepts canonical chain messages; it does not silently repair invalid
messages. Keep the experimental label until coverage has independently reviewed
requirements, representative positive and negative scenarios, reproducible
revision-bound runs, and a documented compatibility policy. Expand coverage one
product at a time; adding a builder alone must never imply verified lifecycle support.
