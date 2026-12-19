---
title: "v35 downstream gas and ETH proof rollout"
---

## [1] Scope and gas policy

The v35 chain policy sets `min_gas_price = 10 ubadge/gas` and
`block.max_gas = 100000000` (reconfirm both before release). The fee is in
`ubadge` (9 decimals per BADGE), not wei. EVM wallets obtain their own EVM gas
prices from the node—never copy the Cosmos `ubadge` price into EVM wei fields.

## [2] Consumer behavior

- Native simulation stays node-driven. Default fees use the final buffered gas
  limit, not raw simulated usage: `gas = ceil(gasUsed * 1.3)`,
  `fee = gas * 10 ubadge`.
- The frontend pays native transaction fees in `ubadge`, including BitBadges-source
  IBC sends (counterparty-chain fee policy is unchanged). Verify cached wallet
  chain settings during rollout.
- Never fall back to a static gas limit when simulation or estimation fails:
  surface the error and retry only after fixing the transaction or endpoint.
  `simulate: false` is a deliberate caller override, not a fallback.
- Explicit Cosmos fees must use `ubadge` and meet the floor times declared gas.
  Ten `ubadge/gas` is a **floor**, not a guarantee of inclusion under congestion;
  on a required-fee error, re-simulate and reprice.

## [3] ETH proof lookup

Proof submission is unchanged: send the original `nonce` and cryptographic
`signature`. Never replace the signature in a submitted proof with its nonce.

After v35, `QueryGetETHSignatureTrackerRequest.signature` (and the equivalent
EVM precompile JSON query) is a legacy field name whose **value must be the
nonce** with matching approval scope fields. Passing raw signature bytes queries
a different tracker key and can misleadingly report zero usage. Do not rename
generated protobuf fields locally.

Indexer Merkle projection accepts only actual Merkle challenge events with a
valid leaf index; ETH-signature events must never synthesize leaf `0` usage.
This prevents new incorrect records and does **not** repair existing Mongo data.
ETH events currently omit the nonce, so do not infer a complete nonce usage
mirror from them. Historical pre-v35 signature-keyed usage is not migrated; the
chain rejects legacy voucher messages entirely, so old vouchers must be reissued.

## [4] Release order and gates

1. Human reviewers approve and merge the companion PRs. Keep them draft until
   local checks and cross-repo integration verification are acceptable.
2. Build and test the SDK, then have the release owner publish `bitbadges@0.45.0`.
   Version 0.44.0 is already published and does not contain these fixes. The PR
   prepares the version but does not publish it. Pin 0.45.0 in both consumers and
   regenerate their lockfiles after publication; rerun CI with the installed package.
3. Build and deploy the backend and frontend fixes together with the v35 rollout.
   EIP-712 session verification now requires the new SDK export, so publication
   and consumer pins are release gates. Deploy the indexer before the frontend.
   Deploying native fee changes
   early increases fees before the upgrade; choose the activation window explicitly.
4. Confirm the upgraded chain's parameters and run the checks below against an
   authorized rehearsal/staging node. Do not use production for trial writes.
5. Keep `MsgEthereumTx` circuit-breaker disabled until the separately approved
   post-v35 operational checks are complete. These PRs do not enable it. Use an
   isolated rehearsal chain where EVM submission is explicitly allowed for EVM tests.

Record deployed frontend/backend SHAs, SDK version, chain height and parameters,
and observed transaction hashes in the release record. If a downstream rollback
is necessary after v35, do not restore the old underpriced or fixed-limit senders;
pause affected submission paths and deploy a compatible correction. This runbook
does not authorize chain rollback, DB deletion, publishing, or deployment.

## [5] Verification checklist

- [ ] Inspect an actual signed native payload: final buffered gas within cap,
  `ubadge` fee at least `gas * 10`; test a higher user-selected fee too.
- [ ] Exercise a BitBadges-source IBC transfer with a hash-derived account number
  above `2^53`; verify simulation/signing preserve it. Confirm counterparty sends
  still use their own chain fee policy.
- [ ] Make simulation unavailable and verify no wallet prompt/broadcast occurs.
- [ ] On the rehearsal chain, estimate and execute an authorized precompile call
  requiring more than 5 million gas; the API should not reject it solely due to
  the old ceiling and the SDK must send the buffered estimate. Verify an actual
  revert still fails. Confirm no accepted request exceeds the node/block bound.
- [ ] Submit a bounded faucet batch; inspect its declared gas and fee and confirm
  successful inclusion. An oversized direct batch must fail before signing.
- [ ] Use a fresh ETH proof nonce: query usage before and after execution using
  `signature: nonce`, then verify repeat use is rejected by the chain.
- [ ] Index ETH and real Merkle events (including real leaf `0`) and confirm only
  Merkle events update the Merkle usage document. Check existing affected data
  separately; no automatic cleanup is included.

Local regression tests establish client behavior, not live-chain compatibility.
Unchecked items remain release gates, not completed verification.

## [6] EIP-712 signing and session verification

An Ethereum wallet can return either a native EVM transaction hash or EIP-712-signed
Cosmos transaction bytes. The frontend selects the proof from the returned envelope,
not the wallet type. The indexer verifies EIP-712 bytes against trusted chain IDs and
the on-chain account number, recovers the signer, and consumes the existing
session-bound challenge atomically. Unsupported envelope fields fail closed.

EIP-712 gas simulation uses the Cosmos envelope and buffers once. Failed simulation
stops signing. Explicit fees remain deliberate overrides, validated against the
native floor and block gas cap. If the frontend falls back to a precompile after
the wallet rejects typed-data support, it estimates that precompile including the
sign-in calldata before submitting.

## [7] ETH voucher format v2

Pre-v35 ETH claim vouchers are rejected. Reissue any outstanding vouchers with
`getETHSignatureChallengeMessage` from `bitbadges` (`>=0.45.0`), then use
EIP-191 `signMessage` on that exact string. The helper length-prefixes the chain
ID, nonce, initiator, collection ID, approver, approval level, approval ID, and
challenge tracker ID using UTF-8 byte lengths, removing delimiter ambiguity and
binding the voucher to the execution chain. No legacy fallback is permitted.

Nonce format: 1–256 ASCII letters/digits/underscores/hyphens, single-use within
the collection/approver/level/approval/challenge scope across recipients. The
legacy-named tracker query `signature` field carries this nonce. This change is
independent of EIP-712 transaction signing and automatic transaction sign-in.
