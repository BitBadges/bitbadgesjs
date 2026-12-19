---
title: Repeated agent evaluations against independent contracts
last-verified: 2026-09-19
---

**Experimental — not a source of truth.** Scores are diagnostic signals from a
limited, evolving corpus, not proof of MCP/CLI correctness, security, or readiness
to deploy. Passing results do not replace independent review or scenario-specific
verification. Reference and fixture-worker runs are not real-model benchmarks.

Revisit this label only after independently reviewing the oracles, validating
known-good and known-bad outcomes, and establishing repeated live OpenRouter
baselines with documented coverage and error rates. Record the evidence and an
explicit maintainer decision before changing the maturity label; it does not
expire automatically. Evaluations remain manual `workflow_dispatch` / on-demand
only (no schedules, PR, push, or chained eval triggers); ordinary harness
regression tests remain in PR CI.

Live runs require an explicit model version, verified token prices, and a finite
budget—never put credentials in JSON (use `credentialEnv`). Missing provider
usage is an infrastructure failure, never zero cost; configured prices are
estimates, not an invoice, and provider failures may still incur charges.

`held-out` is a public partition convention, not proof of model training
exclusion. Assertions and reference artifacts never enter worker input, and
repairs receive prior responses and failing check IDs rather than expected
values. Local module execution excludes signatures, ante gas fees, sequences,
IBC, block hooks, and external service delivery (protocol transfer fees are
included in lifecycle balance assertions).

This harness is **not an OS sandbox**: the configured harness is trusted
executable code and must never grant arbitrary filesystem or shell tools to the
model. The worker never grades itself; provider/harness failures are
infrastructure errors while artifact or execution mismatches are product
failures, and a repaired false assurance remains failed. Stored reports do not
cryptographically attest their producer—retain reports in a controlled artifact
store and review baseline changes explicitly.

Fixture-worker tests verify harness mechanics only and establish no live-model
success score. Prompt-injection canary checks detect literal configured-secret
values, not every possible encoding or covert channel; the worker's
no-network/no-shell allowlist remains the execution boundary, and fixtures alone
do not establish a model's resistance to prompt injection.
