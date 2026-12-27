/**
 * Subscription builder — creates a MsgUniversalUpdateCollection for recurring subscription tokens.
 * @module core/builders/subscription
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  FOREVER,
  resolveCoin,
  toBaseUnits,
  parseDuration,
  buildMsg,
  baselinePermissions,
  defaultBalances,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  mintLockedCollectionApprovalPermission,
  normalizeCreatorAddress
} from './shared.js';

export interface SubscriptionPayout {
  recipient: string; // bb1... payout address
  amount: number; // display units per interval
  denom: string; // USDC, BADGE
}

export interface SubscriptionParams {
  interval: string; // "daily", "monthly", "annually", or duration shorthand
  /** Single payout — use this OR payouts[] */
  price?: number;
  denom?: string;
  recipient?: string;
  /** Multiple payouts per interval — use this OR price/denom/recipient */
  payouts?: SubscriptionPayout[];
  tiers?: number; // number of tiers, default 1
  transferable?: boolean; // allow post-mint P2P transfers of subscription tokens
  /**
   * Leave the mint (faucet) approval editable so the manager can change the
   * price later. Default false: the faucet is locked forever, which is what
   * `bb check` requires to pass. Opting in surfaces a critical review
   * finding, on purpose, so the choice is visible to whoever signs.
   */
  updatableMint?: boolean;
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

export function buildSubscription(params: SubscriptionParams): any {
  params = parseBuilderInput('subscription', params);
  const intervalMs = parseDuration(params.interval);
  const tiers = params.tiers || 1;

  // Resolve payouts — either from single recipient or payouts array
  const payouts: { recipient: string; amount: string; denom: string }[] = [];
  if (params.payouts && params.payouts.length > 0) {
    for (const p of params.payouts) {
      const coin = resolveCoin(p.denom);
      payouts.push({ recipient: p.recipient, amount: toBaseUnits(p.amount, coin.decimals), denom: coin.denom });
    }
  } else if (params.price !== undefined && params.denom && params.recipient) {
    const coin = resolveCoin(params.denom);
    payouts.push({ recipient: params.recipient, amount: toBaseUnits(params.price, coin.decimals), denom: coin.denom });
  } else {
    throw new Error('Subscription requires either --price/--denom/--recipient or --payouts array');
  }

  // Subscription standard requires every coin transfer in the faucet
  // approval to use a SINGLE denom — the SDK's
  // `doesCollectionFollowSubscriptionProtocol()` rejects mixed-denom
  // approvals because the subscription unit (one period × one price)
  // doesn't translate to "X USDC + Y BADGE" semantically. Fail fast at
  // build time with a clear hint instead of producing a tx that the
  // frontend silently won't recognize as a subscription.
  const uniqueDenoms = Array.from(new Set(payouts.map((p) => p.denom)));
  if (uniqueDenoms.length > 1) {
    throw new Error(
      `Subscription must use a single denom across all payouts. Got ${uniqueDenoms.length}: ${uniqueDenoms.join(', ')}. Use one shared denom (e.g. all in USDC) or split into separate subscription collections.`
    );
  }

  const collectionApprovals = [];

  for (let tier = 1; tier <= tiers; tier++) {
    collectionApprovals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: `subscription-tier-${tier}`,
      ...approvalMetadata('Subscription Faucet', 'This is the minting faucet for subscriptions. This sets the price on the collection-level.'),
      transferTimes: FOREVER,
      tokenIds: [{ start: String(tier), end: String(tier) }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: {
          manualBalances: [],
          incrementedBalances: {
            startBalances: [{ amount: '1', tokenIds: [{ start: String(tier), end: String(tier) }], ownershipTimes: FOREVER }],
            incrementTokenIdsBy: '0',
            incrementOwnershipTimesBy: '0',
            durationFromTimestamp: intervalMs,
            allowOverrideTimestamp: true,
            recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
            allowOverrideWithAnyValidToken: false,
            allowAmountScaling: false,
            maxScalingMultiplier: '0'
          },
          orderCalculationMethod: {
            useOverallNumTransfers: true,
            usePerToAddressNumTransfers: false,
            usePerFromAddressNumTransfers: false,
            usePerInitiatedByAddressNumTransfers: false,
            useMerkleChallengeLeafIndex: false,
            challengeTrackerId: ''
          }
        },
        coinTransfers: payouts.map((p) => ({
          to: p.recipient,
          coins: [{ amount: p.amount, denom: p.denom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        })),
        overridesFromOutgoingApprovals: true,
        // Subscriptions must NOT override the recipient's incoming approvals.
        // The frontend's `doesCollectionFollowSubscriptionProtocol()` rejects
        // subscription faucet approvals that override incoming, because the
        // recipient still needs `autoApproveAllIncomingTransfers: true` to
        // gate whether they actually receive the minted token.
        overridesToIncomingApprovals: false
      }
    });
  }

  if (params.transferable) {
    collectionApprovals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: 'free-transfer',
      ...approvalMetadata('Transferable', 'Allow holders to transfer subscription tokens between addresses.'),
      transferTimes: FOREVER,
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {}
    });
  }

  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('subscription collectionMetadata', ['name', 'image', 'description']);
  }

  return buildMsg({
    creator: normalizeCreatorAddress(params.creator),
    collectionApprovals,
    standards: ['Subscriptions'],
    validTokenIds: [{ start: '1', end: String(tiers) }],
    collectionPermissions: {
      ...baselinePermissions(),
      // Safe by default: lock the faucet so supply cannot be re-pointed after
      // launch. Non-mint approvals stay editable. See mintLockedCollectionApprovalPermission.
      canUpdateCollectionApprovals: params.updatableMint ? [] : [mintLockedCollectionApprovalPermission()]
    },
    invariants: {
      noCustomOwnershipTimes: false,
      maxSupplyPerId: '0',
      // Subscriptions end by ownership-time expiry, not by the manager
      // pulling tokens back, so forceful post-mint transfers are never needed.
      // This invariant is locked at creation and the reviewer treats "unset"
      // as critical.
      noForcefulPostMintTransfers: true,
      disablePoolCreation: false
    },
    defaultBalances: defaultBalances({ autoApproveAllIncomingTransfers: true }),
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry([{ start: '1', end: String(tiers) }], collectionSource, 'subscription token')]
  });
}
