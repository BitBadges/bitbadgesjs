/**
 * Property-based invariant suite across ALL standard builders in
 * `listStandardBuilders()` (14 collection builders + 5 approval builders)
 * plus `buildPaymentRequestV2`.
 *
 * For randomized valid parameter combinations, asserts:
 *   1. `verifyStandardsCompliance` reports zero violations (valid: true)
 *   2. `reviewCollection` reports zero critical findings
 *   3. `encodeMsgFromJson` -> `toBinary()` -> `fromBinary()` lossless round-trip
 *   4. All `UintRange` arrays (`validTokenIds`, `transferTimes`, `tokenIds`, `ownershipTimes`) are sorted & non-overlapping
 *   5. All `approvalId`s are unique non-empty strings
 */

import fc from 'fast-check';
import { bech32 } from 'bech32';
import * as builders from '@/core/builders/index.js';
import { listStandardBuilders } from '@/core/builders/input-schemas.js';
import { buildPaymentRequestV2, validatePaymentRequestV2Collection, type PaymentRequestV2Params } from '@/core/payment-requests-v2.js';
import { verifyStandardsCompliance } from '@/api-indexer/verify-standards.js';
import { reviewCollection } from '@/core/review.js';
import { encodeMsgFromJson } from '@/transactions/messages/fromJson.js';
import { isCollectionMsg } from '@/cli/utils/normalizeMsg.js';

const BURN_ADDR = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';

/** Deterministic spendable bb1 address generator (never returns the burn address). */
const arbBbAddress: fc.Arbitrary<string> = fc
  .uint8Array({ minLength: 20, maxLength: 20 })
  .filter((bytes) => bytes.some((b) => b !== 0))
  .map((bytes) => bech32.encode('bb', bech32.toWords(Buffer.from(bytes))));

/** Pair of distinct spendable bb1 addresses. */
const arbDistinctAddresses = (count: number): fc.Arbitrary<string[]> =>
  fc
    .uniqueArray(arbBbAddress, { minLength: count, maxLength: count })
    .filter((addrs) => addrs.every((a) => a !== BURN_ADDR));

const arbSafeUri = fc.constantFrom(
  'ipfs://QmYwAPJzv5CZsnAzt8auVZRn5W3dS7n3L2r9mT7g8hK4pQ',
  'https://cdn.bitbadges.io/meta/test.json',
  'https://assets.bitbadges.io/collections/metadata.json'
);

/**
 * Builders that intentionally leave manager controls or forceful transfers open
 * by design (e.g., manager-curated address-list, manager-minted custom-2fa,
 * extensible product-catalog / quests). Every other collection builder MUST
 * produce strictly ZERO critical findings in `reviewCollection()`.
 */
const EXPECTED_DESIGN_CRITICAL_CODES: Record<string, ReadonlySet<string>> = {
  'address-list': new Set([
    'review.audit.supply.mint_approvals_can_be_modified_unlimited_supply_risk',
    'review.audit.transferability.post_mint_transfer_approvals_can_be_modified',
    'review.audit.supply.mint_approval_manager_add_has_no_supply_limits',
    'review.ux.forceful_transfers_allowed'
  ]),
  'custom-2fa': new Set([
    'review.audit.supply.mint_approvals_can_be_modified_unlimited_supply_risk',
    'review.ux.forceful_transfers_not_locked'
  ]),
  'product-catalog': new Set([
    'review.ux.forceful_transfers_not_locked'
  ]),
  quests: new Set([
    'review.audit.supply.mint_approvals_can_be_modified_unlimited_supply_risk',
    'review.audit.transferability.post_mint_transfer_approvals_can_be_modified',
    'review.ux.forceful_transfers_not_locked'
  ]),
  vault: new Set([
    'review.ux.forceful_transfers_not_locked'
  ])
};

const arbDenom = fc.constantFrom('BADGE', 'USDC');
const arbPositiveDisplayAmount = fc.constantFrom(0.5, 1, 2, 5, 10, 25, 100);
const arbDuration = fc.constantFrom('1h', '24h', '7d', '30d');
const arbCollectionId = fc.integer({ min: 1, max: 10_000 }).map(String);

function assertSortedNonOverlappingRanges(ranges: unknown, label: string): void {
  if (!Array.isArray(ranges)) return;
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i] as { start: string | bigint | number; end: string | bigint | number };
    const start = BigInt(r.start);
    const end = BigInt(r.end);
    if (start > end) {
      throw new Error(`${label}[${i}] inverted range: start=${start} > end=${end}`);
    }
    if (i > 0) {
      const prevEnd = BigInt((ranges[i - 1] as any).end);
      if (start <= prevEnd) {
        throw new Error(`${label}[${i}] overlaps or unsorted: prevEnd=${prevEnd}, start=${start}`);
      }
    }
  }
}

function assertApprovalInvariants(approvals: any[], label: string): void {
  const seen = new Set<string>();
  for (let i = 0; i < approvals.length; i++) {
    const a = approvals[i];
    expect(typeof a.approvalId).toBe('string');
    expect(a.approvalId.trim().length).toBeGreaterThan(0);
    if (seen.has(a.approvalId)) {
      throw new Error(`${label}: duplicate approvalId "${a.approvalId}"`);
    }
    seen.add(a.approvalId);
    assertSortedNonOverlappingRanges(a.transferTimes, `${label}.approvals[${i}].transferTimes`);
    assertSortedNonOverlappingRanges(a.tokenIds, `${label}.approvals[${i}].tokenIds`);
    assertSortedNonOverlappingRanges(a.ownershipTimes, `${label}.approvals[${i}].ownershipTimes`);
  }
}

function assertProtoBinaryRoundTrip(msg: { typeUrl: string; value: any }, label: string): void {
  const encoded = encodeMsgFromJson(msg);
  const bytes = encoded.toBinary();
  expect(bytes.length).toBeGreaterThan(0);
  const decoded = encoded.getType().fromBinary(bytes);
  expect(decoded.equals(encoded)).toBe(true);
  // Canonical re-encode produces identical wire bytes
  expect(Buffer.from(decoded.toBinary())).toEqual(Buffer.from(bytes));
  if (!encoded.getType().typeName) {
    throw new Error(`${label}: decoded message missing typeName`);
  }
}

function assertCollectionBuilderInvariants(msg: { typeUrl: string; value: any }, label: string): void {
  expect(isCollectionMsg(msg)).toBe(true);
  const value = msg.value;

  // 1. Standards compliance
  const compliance = verifyStandardsCompliance(value);
  if (!compliance.valid) {
    throw new Error(`${label}: standards violations: ${JSON.stringify(compliance.violations, null, 2)}`);
  }

  // 2. Zero unexpected critical findings in reviewCollection
  const review = reviewCollection(value);
  const allowedDesignCriticals = EXPECTED_DESIGN_CRITICAL_CODES[label] ?? new Set<string>();
  const unexpectedCriticals = review.findings.filter(
    (f) => f.severity === 'critical' && !allowedDesignCriticals.has(f.code)
  );
  if (unexpectedCriticals.length > 0) {
    throw new Error(`${label}: unexpected reviewCollection critical findings: ${JSON.stringify(unexpectedCriticals, null, 2)}`);
  }
  if (allowedDesignCriticals.size === 0) {
    expect(review.summary.critical).toBe(0);
  }

  // 3. Sorted non-overlapping UintRangeArrays + unique non-empty approvalIds
  assertSortedNonOverlappingRanges(value.validTokenIds, `${label}.validTokenIds`);
  if (Array.isArray(value.collectionApprovals)) {
    assertApprovalInvariants(value.collectionApprovals, label);
  }

  // 4. Lossless proto encode -> binary -> decode round-trip
  assertProtoBinaryRoundTrip(msg, label);
}

function assertApprovalBuilderInvariants(msg: { typeUrl: string; value: any }, label: string): void {
  expect(typeof msg.typeUrl).toBe('string');
  expect(msg.typeUrl.startsWith('/tokenization.')).toBe(true);
  const approvals = msg.value?.approval
    ? [msg.value.approval]
    : Array.isArray(msg.value?.incomingApprovals)
      ? msg.value.incomingApprovals
      : Array.isArray(msg.value?.outgoingApprovals)
        ? msg.value.outgoingApprovals
        : [];
  expect(approvals.length).toBeGreaterThan(0);
  assertApprovalInvariants(approvals, label);
  assertProtoBinaryRoundTrip(msg, label);
}

/** Parameter arbitraries keyed by every builder ID in `listStandardBuilders()`. */
const BUILDER_PARAM_ARBITRARIES: Record<string, fc.Arbitrary<Record<string, unknown>>> = {
  'address-list': fc.record({
    uri: arbSafeUri,
    creator: arbBbAddress
  }),
  auction: fc.record({
    uri: arbSafeUri,
    seller: arbBbAddress,
    bidDeadline: arbDuration,
    acceptWindow: arbDuration
  }),
  bid: fc.record({
    address: arbBbAddress,
    collectionId: arbCollectionId,
    tokenIds: fc.integer({ min: 1, max: 500 }).map(String),
    price: arbPositiveDisplayAmount,
    denom: arbDenom,
    expiration: arbDuration
  }),
  bounty: fc
    .tuple(arbDistinctAddresses(3), arbSafeUri, arbPositiveDisplayAmount, arbDenom, arbDuration)
    .map(([addrs, uri, amount, denom, expiration]) => ({
      uri,
      amount,
      denom,
      verifier: addrs[0],
      recipient: addrs[1],
      submitter: addrs[2],
      expiration
    })),
  'credit-token': fc.record({
    uri: arbSafeUri,
    paymentDenom: arbDenom,
    recipient: arbBbAddress
  }),
  crowdfund: fc.record({
    uri: arbSafeUri,
    goal: arbPositiveDisplayAmount,
    denom: arbDenom,
    crowdfunder: arbBbAddress,
    deadline: arbDuration
  }),
  'custom-2fa': fc.record({
    uri: arbSafeUri,
    creator: arbBbAddress
  }),
  intent: fc
    .tuple(arbBbAddress, arbCollectionId, arbPositiveDisplayAmount, arbPositiveDisplayAmount, arbDuration)
    .map(([address, collectionId, payAmount, receiveAmount, expiration]) => ({
      address,
      collectionId,
      payDenom: 'BADGE',
      payAmount,
      receiveDenom: 'USDC',
      receiveAmount,
      expiration
    })),
  listing: fc.record({
    address: arbBbAddress,
    collectionId: arbCollectionId,
    tokenIds: fc.integer({ min: 1, max: 500 }).map(String),
    price: arbPositiveDisplayAmount,
    denom: arbDenom,
    expiration: arbDuration
  }),
  'payment-request': fc
    .tuple(arbDistinctAddresses(2), arbSafeUri, arbPositiveDisplayAmount, arbDenom, arbDuration)
    .map(([addrs, uri, amount, denom, expiration]) => ({
      uri,
      amount,
      denom,
      payer: addrs[0],
      recipient: addrs[1],
      expiration
    })),
  'pm-buy-intent': fc.record({
    address: arbBbAddress,
    collectionId: arbCollectionId,
    token: fc.constantFrom('yes', 'no'),
    amount: fc.integer({ min: 1, max: 50 }),
    price: fc.constantFrom(0.1, 0.25, 0.5, 0.75, 0.9),
    denom: arbDenom,
    expiration: arbDuration
  }),
  'pm-sell-intent': fc.record({
    address: arbBbAddress,
    collectionId: arbCollectionId,
    token: fc.constantFrom('yes', 'no'),
    amount: fc.integer({ min: 1, max: 50 }),
    price: fc.constantFrom(0.1, 0.25, 0.5, 0.75, 0.9),
    denom: arbDenom,
    expiration: arbDuration
  }),
  'prediction-market': fc.record({
    uri: arbSafeUri,
    verifier: arbBbAddress,
    denom: arbDenom
  }),
  'product-catalog': fc.record({
    uri: arbSafeUri,
    storeAddress: arbBbAddress,
    products: fc.array(
      fc.record({
        name: fc.constantFrom('Widget', 'Pro Plan', 'Starter Pack', 'API Credits'),
        price: arbPositiveDisplayAmount,
        denom: arbDenom,
        uri: arbSafeUri
      }),
      { minLength: 1, maxLength: 4 }
    )
  }),
  quests: fc.oneof(
    fc.record({
      uri: arbSafeUri,
      reward: arbPositiveDisplayAmount,
      denom: arbDenom,
      maxClaims: fc.integer({ min: 1, max: 50 }),
      claimCodes: fc.array(fc.constantFrom('alpha-code', 'beta-code', 'gamma-code', 'delta-code'), {
        minLength: 1,
        maxLength: 5
      })
    }),
    fc.record({
      uri: arbSafeUri,
      reward: arbPositiveDisplayAmount,
      denom: arbDenom,
      maxClaims: fc.integer({ min: 1, max: 50 }),
      merkleRoot: fc.constantFrom('a'.repeat(64), '0f'.repeat(32)),
      expectedProofLength: fc.integer({ min: 0, max: 6 })
    })
  ),
  'smart-token': fc.record({
    uri: arbSafeUri,
    backingCoin: arbDenom,
    symbol: fc.constantFrom('vBADGE', 'wUSDC', 'stBADGE')
  }),
  'spendable-credit': fc.record({
    paymentDenom: arbDenom,
    provider: arbBbAddress,
    serviceId: fc.constantFrom('image-gen', 'llm-tokens', 'compute-v1'),
    pricePerPack: fc.constantFrom('1000000', '1000000000000000000', '25000000000000000000'),
    creditsPerPack: fc.constantFrom('10', '100', '1000'),
    uri: arbSafeUri
  }),
  subscription: fc.record({
    uri: arbSafeUri,
    interval: fc.constantFrom('7d', '30d', 'monthly', 'annually'),
    price: arbPositiveDisplayAmount,
    denom: arbDenom,
    recipient: arbBbAddress
  }),
  vault: fc.record({
    uri: arbSafeUri,
    backingCoin: arbDenom,
    symbol: fc.constantFrom('vBADGE', 'sUSDC')
  })
};

const arbPaymentRequestV2Params: fc.Arbitrary<PaymentRequestV2Params> = fc
  .tuple(
    fc.constantFrom<'invoice' | 'payment-link'>('invoice', 'payment-link'),
    fc.constantFrom<'anyone' | 'addresses'>('anyone', 'addresses'),
    fc.boolean(),
    fc.integer({ min: 1, max: 3 }),
    arbDistinctAddresses(4),
    arbSafeUri,
    fc.constantFrom('abadge', 'ubadge', 'ibc/usdc-test'),
    fc.bigInt({ min: 1n, max: 100n * 10n ** 18n })
  )
  .map(([kind, payerKind, usePartial, numObligations, addrs, uri, denom, baseAmount]) => {
    const recipient = addrs[0];
    const payers = addrs.slice(1);
    const now = BigInt(Date.now());
    const startTime = (now + 1000n).toString();
    const endTime = (now + 7n * 24n * 3600n * 1000n).toString();

    const obligations = Array.from({ length: numObligations }, (_, idx) => {
      const base: any = {
        id: `ob-${idx + 1}`,
        payer:
          payerKind === 'anyone'
            ? { kind: 'anyone' as const }
            : { kind: 'addresses' as const, addresses: payers.slice(0, Math.max(1, (idx % payers.length) + 1)) },
        payouts: [{ recipient, denom, amount: (baseAmount + BigInt(idx)).toString() }],
        startTime,
        endTime
      };
      if (kind === 'invoice') {
        if (usePartial) {
          base.partial = { targetUnits: String(idx + 2) };
        } else {
          base.requiredPayments = '1';
        }
      }
      return base;
    });

    return {
      version: 2 as const,
      kind,
      obligations,
      uri
    };
  });

describe('Standard Builders & PaymentRequestV2 property-based invariants', () => {
  const catalog = listStandardBuilders();

  it('covers 100% of builders returned by listStandardBuilders()', () => {
    const catalogIds = catalog.map((b) => b.id).sort();
    const coveredIds = Object.keys(BUILDER_PARAM_ARBITRARIES).sort();
    expect(coveredIds).toEqual(catalogIds);
  });

  for (const entry of catalog) {
    it(`builder "${entry.id}" (${entry.builder}) satisfies compliance, review, range, approvalId, and proto invariants`, () => {
      const fn = builders[entry.builder as keyof typeof builders] as (params: any) => any;
      expect(typeof fn).toBe('function');
      const arb = BUILDER_PARAM_ARBITRARIES[entry.id];
      expect(arb).toBeDefined();

      fc.assert(
        fc.property(arb, (params) => {
          const msg = fn(params);
          if (isCollectionMsg(msg)) {
            assertCollectionBuilderInvariants(msg, entry.id);
          } else {
            assertApprovalBuilderInvariants(msg, entry.id);
          }
        }),
        { numRuns: 12 }
      );
    });
  }

  it('buildPaymentRequestV2 satisfies validator, compliance, review, range, approvalId, and proto invariants', () => {
    fc.assert(
      fc.property(arbPaymentRequestV2Params, (params) => {
        const msg = buildPaymentRequestV2(params);
        const v2Check = validatePaymentRequestV2Collection(msg.value);
        if (!v2Check.valid) {
          throw new Error(`payment-request-v2 validation failed: ${v2Check.errors.join('; ')}`);
        }
        assertCollectionBuilderInvariants(msg, 'payment-request-v2');
      }),
      { numRuns: 25 }
    );
  });
});
