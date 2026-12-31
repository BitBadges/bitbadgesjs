import { isAddressValid } from '../../address-converter/converter.js';
import { parseBuilderInput } from './input-schemas.js';
import {
  BURN_ADDRESS,
  MAX_UINT64,
  FOREVER,
  resolveCoin,
  buildMsg,
  frozenPermissions,
  defaultBalances,
  scalingBalances,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  normalizeCreatorAddress,
  assertNotEpochSeconds
} from './shared.js';

export interface SpendableCreditPurchaseOption {
  pricePerPack: string;
  creditsPerPack: string;
  purchaseType: 'fixed' | 'scaled';
  maxPacks?: string;
}

export interface SpendableCreditParams {
  paymentDenom: string;
  provider: string;
  serviceId: string;
  /** Positive integer payment base units per pack. */
  pricePerPack?: string;
  /** Positive whole service units per pack. */
  creditsPerPack?: string;
  purchaseOptions?: SpendableCreditPurchaseOption[];
  /** Inclusive Unix milliseconds; omitted means no expiry. */
  expiresAt?: string;
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

export function buildSpendableCredit(params: SpendableCreditParams): any {
  params = parseBuilderInput('spendable-credit', params);
  if (params.purchaseOptions && (params.pricePerPack !== undefined || params.creditsPerPack !== undefined))
    throw new Error('Use purchaseOptions or legacy pack fields, not both.');
  const options: SpendableCreditPurchaseOption[] = params.purchaseOptions ?? [
    {
      pricePerPack: params.pricePerPack ?? '',
      creditsPerPack: params.creditsPerPack ?? '',
      purchaseType: 'scaled'
    }
  ];
  if (!options.length || options.length > 20) throw new Error('Provide between 1 and 20 purchase options.');
  const COIN_AMOUNT_LIMIT = 1n << 255n;
  const positiveUint64 = (value: string, field: string) => {
    if (!/^[1-9][0-9]*$/.test(value) || BigInt(value) > BigInt(MAX_UINT64)) throw new Error(`${field} must be a positive uint64 integer.`);
  };
  const positiveCoinAmount = (value: string, field: string) => {
    if (!/^[1-9][0-9]*$/.test(value) || BigInt(value) >= COIN_AMOUNT_LIMIT) throw new Error(`${field} must be a positive integer within supported coin range.`);
  };
  positiveUint64(params.expiresAt ?? MAX_UINT64, 'expiresAt');
  if (params.expiresAt !== undefined) {
    assertNotEpochSeconds(params.expiresAt, { mode: 'unix_ms_only', flag: '--expires-at' });
  }
  const normalized = options.map((option) => {
    positiveCoinAmount(option.pricePerPack, 'pricePerPack');
    positiveUint64(option.creditsPerPack, 'creditsPerPack');
    const creditsCeiling = BigInt(MAX_UINT64) / BigInt(option.creditsPerPack);
    const paymentCeiling = (COIN_AMOUNT_LIMIT - 1n) / BigInt(option.pricePerPack);
    const ceiling = creditsCeiling < paymentCeiling ? creditsCeiling : paymentCeiling;
    const maxPacks = option.maxPacks ?? (option.purchaseType === 'fixed' ? '1' : String(ceiling));
    positiveUint64(maxPacks, 'maxPacks');
    if (BigInt(maxPacks) > ceiling || (option.purchaseType === 'fixed' && maxPacks !== '1')) throw new Error('Invalid maximum packs.');
    return { ...option, maxPacks };
  });
  if (!params.provider.startsWith('bb1') || !isAddressValid(params.provider)) throw new Error('Provider must be a valid BitBadges address.');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(params.serviceId))
    throw new Error('Service ID must contain 1–64 letters, digits, dots, underscores, or hyphens.');
  const coin = resolveCoin(params.paymentDenom);
  const metadata = metadataFromFlat(params);
  if (!metadata) throw new MetadataMissingError('spendable-credit collectionMetadata', ['name', 'image', 'description']);
  const scope = {
    initiatedByListId: 'All',
    transferTimes: [{ start: '1', end: params.expiresAt ?? MAX_UINT64 }],
    ownershipTimes: FOREVER,
    tokenIds: [{ start: '1', end: '1' }],
    version: '0'
  };
  return buildMsg({
    creator: normalizeCreatorAddress(params.creator),
    standards: ['Spendable Credit'],
    customData: JSON.stringify({ spendableCredit: { version: 1, provider: params.provider, serviceId: params.serviceId } }),
    collectionMetadata: metadata,
    tokenMetadata: [tokenMetadataEntry(scope.tokenIds, metadata, 'spendable credit')],
    validTokenIds: scope.tokenIds,
    collectionPermissions: frozenPermissions(),
    defaultBalances: defaultBalances(),
    invariants: { noCustomOwnershipTimes: true, noForcefulPostMintTransfers: true, disablePoolCreation: true },
    collectionApprovals: [
      ...normalized.map((option, index) => ({
        ...scope,
        approvalId: index === 0 ? 'spendable-purchase' : `spendable-purchase-${index + 1}`,
        fromListId: 'Mint',
        toListId: 'All',
        ...approvalMetadata('Purchase credits', 'Purchase whole service credits. Terms are immutable; purchases are nonrefundable.'),
        approvalCriteria: {
          predeterminedBalances: {
            ...scalingBalances(option.creditsPerPack, option.maxPacks),
            incrementedBalances: {
              ...scalingBalances(option.creditsPerPack, option.maxPacks).incrementedBalances,
              allowAmountScaling: option.purchaseType === 'scaled',
              maxScalingMultiplier: option.purchaseType === 'scaled' ? option.maxPacks : '0'
            }
          },
          coinTransfers: [
            {
              to: params.provider,
              coins: [{ denom: coin.denom, amount: option.pricePerPack }],
              overrideFromWithApproverAddress: false,
              overrideToWithInitiator: false
            }
          ],
          overridesFromOutgoingApprovals: true,
          mustPrioritize: true
        }
      })),
      {
        ...scope,
        approvalId: 'spendable-consume',
        fromListId: '!Mint',
        toListId: BURN_ADDRESS,
        ...approvalMetadata(
          'Consume credits',
          'Holder-authorized consumption is irreversible. The provider verifies the confirmed receipt before service delivery.'
        ),
        approvalCriteria: { requireFromEqualsInitiatedBy: true, mustPrioritize: true }
      }
    ]
  });
}
