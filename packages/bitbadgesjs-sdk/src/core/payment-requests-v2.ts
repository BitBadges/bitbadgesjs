import { bech32 } from 'bech32';
import { z } from 'zod';
import { convertToBitBadgesAddress, isAddressValid } from '../address-converter/converter.js';
import {
  FOREVER,
  BURN_ADDRESS,
  buildMsg,
  frozenPermissions,
  defaultBalances,
  mintToBurnBalances,
  zeroMaxTransfers,
  metadataFromFlat,
  tokenMetadataEntry,
  normalizeCreatorAddress
} from './builders/shared.js';

const MAX_UINT64 = (1n << 64n) - 1n;
const COIN_AMOUNT_LIMIT = 1n << 255n;
const integer = z
  .string()
  .regex(/^[1-9][0-9]*$/, 'Expected a positive base-unit integer string')
  .refine((v) => BigInt(v) <= MAX_UINT64, 'Integer exceeds uint64');
const coinAmount = z
  .string()
  .regex(/^[1-9][0-9]*$/, 'Expected a positive base-unit integer string')
  .refine((v) => BigInt(v) < COIN_AMOUNT_LIMIT, 'Coin amount exceeds supported range');
function isCanonicalSpendableBitBadgesAddress(v: string): boolean {
  if (!v.startsWith('bb1') || v !== v.toLowerCase() || v === BURN_ADDRESS) {
    return false;
  }
  if (!isAddressValid(v) || convertToBitBadgesAddress(v) !== v) {
    return false;
  }
  try {
    const { prefix, words } = bech32.decode(v);
    if (prefix !== 'bb') return false;
    const bytes = Buffer.from(bech32.fromWords(words));
    return bytes.length === 20 && bech32.encode('bb', bech32.toWords(bytes)) === v;
  } catch {
    return false;
  }
}

const address = z.string().refine(isCanonicalSpendableBitBadgesAddress, 'Expected a canonical spendable BitBadges address');

export const paymentObligationSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    payer: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('anyone') }).strict(),
      z
        .object({
          kind: z.literal('addresses'),
          addresses: z
            .array(address)
            .min(1)
            .max(100)
            .refine((a) => new Set(a).size === a.length, 'Duplicate payers')
        })
        .strict()
    ]),
    payouts: z
      .array(z.object({ recipient: address, denom: z.string().regex(/^[a-zA-Z][a-zA-Z0-9/:._-]{2,127}$/), amount: coinAmount }).strict())
      .min(1)
      .max(50),
    startTime: integer,
    endTime: integer,
    dueAt: integer.optional(),
    requiredPayments: integer.optional(),
    distinctPayers: z.boolean().optional(),
    partial: z.object({ targetUnits: integer }).strict().optional()
  })
  .strict();

export const paymentRequestV2TermsSchema = z
  .object({
    version: z.literal(2),
    kind: z.enum(['invoice', 'payment-link']),
    obligations: z.array(paymentObligationSchema).min(1).max(100)
  })
  .strict()
  .superRefine((terms, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (new Set(terms.obligations.map((o) => o.id)).size !== terms.obligations.length) fail('Duplicate obligation IDs');
    for (const o of terms.obligations) {
      if (BigInt(o.startTime) > BigInt(o.endTime)) fail(`Invalid payment window for ${o.id}`);
      if (o.dueAt && (BigInt(o.dueAt) < BigInt(o.startTime) || BigInt(o.dueAt) > BigInt(o.endTime)))
        fail(`Due date outside payment window for ${o.id}`);
      if (o.partial && (o.requiredPayments !== undefined || o.distinctPayers)) fail('Partial payments cannot also require a distinct payment count');
      if (terms.kind === 'payment-link' && (o.requiredPayments !== undefined || o.partial || o.distinctPayers))
        fail('Reusable links must have unlimited fixed payments');
      if (o.distinctPayers && o.payer.kind === 'addresses' && BigInt(o.requiredPayments ?? '1') > BigInt(o.payer.addresses.length))
        fail('Required distinct payers exceed eligible roster');
      const payoutKeys = new Set<string>();
      const payoutRecipients = new Set<string>();
      for (let pi = 0; pi < o.payouts.length; pi++) {
        const p = o.payouts[pi];
        payoutKeys.add(`${p.recipient}:${p.denom}`);
        payoutRecipients.add(p.recipient);
      }
      if (payoutKeys.size !== o.payouts.length) fail('Duplicate payout recipient and denomination');
      if (o.payer.kind === 'addresses' && o.payer.addresses.some((payer) => payoutRecipients.has(payer)))
        fail('Eligible payers cannot also receive a payout');
      for (const p of o.payouts)
        if (BigInt(p.amount) * BigInt(o.partial?.targetUnits ?? o.requiredPayments ?? '1') >= COIN_AMOUNT_LIMIT)
          fail('Total payout exceeds supported coin range');
      const totals = new Map<string, bigint>();
      for (const payout of o.payouts) totals.set(payout.denom, (totals.get(payout.denom) ?? 0n) + BigInt(payout.amount));
      const maxPaymentUnits = BigInt(o.partial?.targetUnits ?? '1');
      for (const total of totals.values())
        if (total * maxPaymentUnits >= COIN_AMOUNT_LIMIT) fail('Aggregate denomination payout exceeds supported coin range');
    }
  });

export type PaymentObligation = z.infer<typeof paymentObligationSchema>;
export type PaymentRequestV2Terms = z.infer<typeof paymentRequestV2TermsSchema>;
export type PaymentRequestV2Type = 'specific' | 'anyone' | 'one' | 'all' | 'threshold' | 'installments' | 'partial' | 'target' | 'link' | 'custom';

/** Infer the display category of validated terms without changing their payment semantics. */
export function getPaymentRequestV2Type({ kind, obligations: terms }: PaymentRequestV2Terms): PaymentRequestV2Type {
  if (kind === 'payment-link') return 'link';
  if (terms.length === 1) {
    const term = terms[0];
    if (term.partial) return term.payer.kind === 'anyone' ? 'target' : term.payer.addresses.length === 1 ? 'partial' : 'custom';
    if (BigInt(term.requiredPayments ?? '1') > 1n) return term.distinctPayers ? 'threshold' : 'custom';
    return term.payer.kind === 'anyone' ? 'anyone' : term.payer.addresses.length === 1 ? 'specific' : 'one';
  }
  if (
    !terms.every(
      (term) => !term.partial && (term.requiredPayments ?? '1') === '1' && term.payer.kind === 'addresses' && term.payer.addresses.length === 1
    )
  )
    return 'custom';
  const firstPayouts = terms[0].payouts;
  const firstSet = new Set<string>();
  let hasPipeChar = false;
  for (let i = 0; i < firstPayouts.length; i++) {
    const k = `${firstPayouts[i].recipient}:${firstPayouts[i].denom}`;
    if (!hasPipeChar && k.includes('|')) hasPipeChar = true;
    firstSet.add(k);
  }
  if (!hasPipeChar) {
    for (let ti = 1; ti < terms.length; ti++) {
      const payouts = terms[ti].payouts;
      const seen = new Set<string>();
      // complexity-ok: linear O(P) set equality check without per-term sorting
      for (let pi = 0; pi < payouts.length; pi++) {
        const k = `${payouts[pi].recipient}:${payouts[pi].denom}`;
        if (k.includes('|')) {
          hasPipeChar = true;
          break;
        }
        if (!firstSet.has(k)) return 'custom';
        seen.add(k);
      }
      if (hasPipeChar) break;
      if (seen.size !== firstSet.size) return 'custom';
    }
  }
  if (hasPipeChar) {
    const payoutShape = (term: PaymentObligation) => [...new Set(term.payouts.map((p) => `${p.recipient}:${p.denom}`))].sort().join('|');
    const firstShape = payoutShape(terms[0]);
    // complexity-ok: fallback for synthetic pipe-containing strings only
    if (!terms.every((term) => payoutShape(term) === firstShape)) return 'custom';
  }
  const payers = new Set(terms.flatMap((term) => (term.payer.kind === 'addresses' ? term.payer.addresses : [])));
  return payers.size === 1 ? 'installments' : payers.size === terms.length ? 'all' : 'custom';
}

export type PaymentRequestV2Params = PaymentRequestV2Terms & {
  uri?: string;
  name?: string;
  image?: string;
  description?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
};
export type PaymentRequestV2Validation = { valid: boolean; errors: string[]; warnings: string[]; terms?: PaymentRequestV2Terms };
export type PaymentRequestV2Collection = {
  collectionId?: unknown;
  isArchived?: boolean;
  mintEscrowCoinsToTransfer?: readonly unknown[];
  customData?: string;
  standards?: readonly string[];
  collectionApprovals?: readonly unknown[];
  collectionPermissions?: unknown;
  validTokenIds?: unknown;
  invariants?: unknown;
  aliasPaths?: readonly unknown[];
  aliasPathsToAdd?: readonly unknown[];
  cosmosCoinWrapperPaths?: readonly unknown[];
  cosmosCoinWrapperPathsToAdd?: readonly unknown[];
};

export function paymentRequestV2Approvals(terms: PaymentRequestV2Terms) {
  return terms.obligations.map((o, i) => {
    const approvalId = `payment-v2-${o.id}`;
    const tokenIds = [{ start: String(i + 1), end: String(i + 1) }];
    const predeterminedBalances = mintToBurnBalances();
    predeterminedBalances.incrementedBalances.startBalances[0].tokenIds = tokenIds;
    if (o.partial) {
      predeterminedBalances.incrementedBalances.allowAmountScaling = true;
      predeterminedBalances.incrementedBalances.maxScalingMultiplier = o.partial.targetUnits;
    }
    return {
      fromListId: 'Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: o.payer.kind === 'anyone' ? `!(${[...new Set(o.payouts.map((p) => p.recipient))].join(':')})` : o.payer.addresses.join(':'),
      approvalId,
      uri: '',
      customData: '',
      version: '0',
      transferTimes: [{ start: o.startTime, end: o.endTime }],
      tokenIds,
      ownershipTimes: FOREVER,
      approvalCriteria: {
        predeterminedBalances,
        maxNumTransfers: {
          ...zeroMaxTransfers(approvalId),
          overallMaxNumTransfers: o.partial || terms.kind === 'payment-link' ? '0' : (o.requiredPayments ?? '1'),
          perInitiatedByAddressMaxNumTransfers: o.distinctPayers ? '1' : '0'
        },
        approvalAmounts: {
          overallApprovalAmount: o.partial?.targetUnits ?? '0',
          perToAddressApprovalAmount: '0',
          perFromAddressApprovalAmount: '0',
          perInitiatedByAddressApprovalAmount: '0',
          amountTrackerId: approvalId,
          resetTimeIntervals: { startTime: '0', intervalLength: '0' }
        },
        coinTransfers: o.payouts.map((p) => ({
          to: p.recipient,
          coins: [{ denom: p.denom, amount: p.amount }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        })),
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: true,
        mustPrioritize: true
      }
    };
  });
}

const invariants = { noCustomOwnershipTimes: true, maxSupplyPerId: '0', noForcefulPostMintTransfers: true, disablePoolCreation: true };

export function buildPaymentRequestV2(params: PaymentRequestV2Params) {
  const { uri, name, image, description, creator, ...input } = params;
  const terms = paymentRequestV2TermsSchema.parse(input);
  const metadata = metadataFromFlat({ uri, name, image, description });
  if (!metadata) throw new Error('Payment request metadata requires uri or name, image and description');
  const validTokenIds = [{ start: '1', end: String(terms.obligations.length) }];
  return buildMsg({
    creator: normalizeCreatorAddress(creator),
    collectionApprovals: paymentRequestV2Approvals(terms),
    standards: [terms.kind === 'invoice' ? 'PaymentRequestV2' : 'PaymentLinkV1'],
    customData: JSON.stringify({ paymentRequest: terms }),
    validTokenIds,
    collectionPermissions: frozenPermissions(),
    defaultBalances: defaultBalances(),
    invariants,
    collectionMetadata: metadata,
    tokenMetadata: [tokenMetadataEntry(validTokenIds, metadata, 'payment receipt')]
  });
}

function normalized(value: any): any {
  if (value === undefined || value === null || value === false || value === '' || value === '0' || value === 0 || value === 0n) return undefined;
  if (typeof value === 'bigint' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.length ? value.map(normalized) : undefined;
  if (typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const entry = normalized(value[key]);
    if (entry !== undefined) result[key] = entry;
  }
  return Object.keys(result).length ? result : undefined;
}
const same = (a: unknown, b: unknown) => JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
const onChainApproval = (value: any) => {
  const approval = { ...value };
  for (const key of ['uri', 'customData', 'details', 'fromList', 'toList', 'initiatedByList']) delete approval[key];
  return approval;
};

export function validatePaymentRequestV2Collection(collection: PaymentRequestV2Collection): PaymentRequestV2Validation {
  const errors: string[] = [];
  try {
    if (collection.isArchived !== undefined && collection.isArchived !== false) errors.push('Payment collections cannot be archived');
    if (
      collection.mintEscrowCoinsToTransfer !== undefined &&
      (!Array.isArray(collection.mintEscrowCoinsToTransfer) || collection.mintEscrowCoinsToTransfer.length > 0)
    )
      errors.push('Direct payment collections cannot fund mint escrow');
    const updateFlags = ['updateCollectionApprovals', 'updateCollectionPermissions', 'updateCustomData', 'updateStandards', 'updateValidTokenIds'];
    if (updateFlags.some((flag) => Object.prototype.hasOwnProperty.call(collection, flag))) {
      if (String(collection.collectionId) !== '0') errors.push('Frozen payment terms cannot be updated; create a new collection');
      for (const flag of updateFlags) if ((collection as any)[flag] !== true) errors.push(`Payment creation requires ${flag}`);
    }
    const envelope = z
      .object({ paymentRequest: paymentRequestV2TermsSchema })
      .strict()
      .parse(JSON.parse(collection.customData ?? '{}'));
    const terms = envelope.paymentRequest;
    if (!same(collection.standards, [terms.kind === 'invoice' ? 'PaymentRequestV2' : 'PaymentLinkV1'])) errors.push('Unexpected payment standard');
    if (!same(collection.validTokenIds, [{ start: '1', end: String(terms.obligations.length) }])) errors.push('Invalid obligation token IDs');
    if (!same(collection.invariants, invariants)) errors.push('Unsupported payment invariants');
    if (!same((collection.collectionApprovals ?? []).map(onChainApproval), paymentRequestV2Approvals(terms).map(onChainApproval)))
      errors.push('Approvals differ from payment terms');
    const permissions = { ...(collection.collectionPermissions as any) };
    permissions.canUpdateCollectionApprovals = permissions.canUpdateCollectionApprovals?.map(onChainApproval);
    if (!same(permissions, frozenPermissions())) errors.push('Payment terms are not frozen');
    if (
      [collection.aliasPaths, collection.aliasPathsToAdd, collection.cosmosCoinWrapperPaths, collection.cosmosCoinWrapperPathsToAdd].some(
        (paths) => (paths?.length ?? 0) > 0
      )
    )
      errors.push('Payment receipts cannot have conversion paths');
    return { valid: errors.length === 0, errors, warnings: [], ...(errors.length ? {} : { terms }) };
  } catch (e) {
    return { valid: false, errors: [`Invalid payment terms: ${e instanceof Error ? e.message : String(e)}`], warnings: [] };
  }
}

export function extractPaymentRequestV2Details(collection: PaymentRequestV2Collection): PaymentRequestV2Terms | null {
  return validatePaymentRequestV2Collection(collection).terms ?? null;
}

export function buildPaymentRequestV2PayMsg(
  creator: string,
  collectionId: string,
  collection: PaymentRequestV2Collection,
  obligationId: string,
  units = '1'
) {
  const terms = extractPaymentRequestV2Details(collection);
  if (!terms) throw new Error('Invalid payment collection');
  address.parse(creator);
  integer.parse(collectionId);
  const sourceId = collection.collectionId;
  if (
    !['string', 'number', 'bigint'].includes(typeof sourceId) ||
    (typeof sourceId === 'number' && !Number.isSafeInteger(sourceId)) ||
    !integer.safeParse(String(sourceId)).success ||
    String(sourceId) !== collectionId
  )
    throw new Error('Payment collection ID must match the existing target collection ID');
  integer.parse(units);
  const index = terms.obligations.findIndex((o) => o.id === obligationId);
  if (index < 0) throw new Error('Unknown payment obligation');
  const o = terms.obligations[index];
  if (o.payer.kind === 'addresses' && !o.payer.addresses.includes(creator)) throw new Error('Payer is not eligible for this obligation');
  if (o.payouts.some((p) => p.recipient === creator)) throw new Error('Payer cannot also receive a payout');
  if ((!o.partial && units !== '1') || (o.partial && BigInt(units) > BigInt(o.partial.targetUnits)))
    throw new Error('Payment units exceed obligation terms');
  const approval = paymentRequestV2Approvals(terms)[index];
  return {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator,
      collectionId,
      transfers: [
        {
          from: 'Mint',
          toAddresses: [BURN_ADDRESS],
          balances: [{ amount: units, tokenIds: approval.tokenIds, ownershipTimes: FOREVER }],
          prioritizedApprovals: [{ approvalId: approval.approvalId, approvalLevel: 'collection', approverAddress: '', version: '0' }],
          onlyCheckPrioritizedCollectionApprovals: true
        }
      ]
    }
  };
}
