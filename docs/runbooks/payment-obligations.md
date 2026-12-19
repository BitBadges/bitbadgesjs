---
title: Payment obligation standards and verification
last-verified: 2026-09-12
---

Existing `PaymentRequest`, `Invoices`, and `Subscriptions` parsers remain separate and backward compatible alongside `PaymentRequestV2` / `PaymentLinkV1` (`buildPaymentRequestV2`). Inspect the builder schema via `bb build payment-request-v2 --schema` or `bb dev skills payment-obligations`.

Amounts are exact base-unit integer strings with no automatic denomination conversion. Multiple denominations mean all are due together, not a choice of currencies. The amount tracker counts receipt token units, not coins; reject non-integral splits rather than rounding. Installments are separate obligations and payment windows, not conditional milestone release.

Missing or inconsistent evidence is `unknown`, never `unpaid`. Aggregate progress and lifecycle independently so a partially paid expired invoice retains its payment history, preserving denomination-specific totals and per-obligation receipts. Two different approvals cannot share a counter merely by sharing `amountTrackerId`.

Recognize payment requests from on-chain economic terms only—decorative approval URI/customData and indexer enrichment do not affect recognition. Non-default additional criteria or permissions and frozen-term update messages are rejected.

Cancellation, refunds, escrow, conditional release, and alternative-currency choices are deliberately rejected by these strict terms. An independent legacy deny tracker records refusal; it does not cancel the payment approval. Recurring billing continues through `Subscriptions` and user recurring approvals; reusable links are not recurring debit consent. Escrow requires a separately verified balance-based state machine; unrelated payment and progress approvals do not establish atomic funding evidence.

Run the focused SDK tests and build before integration. The private application/indexer must consume the published SDK version together; never deploy a local package symlink. No chain migration is introduced by these standards.
