/**
 * Auction builder — creates a MsgUniversalUpdateCollection for a single-item auction.
 * @module core/builders/auction
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  FOREVER,
  BURN_ADDRESS,
  parseDuration,
  durationToTimestamp,
  buildMsg,
  frozenPermissions,
  defaultBalances,
  zeroMaxTransfers,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  normalizeCreatorAddress
} from './shared.js';

export interface AuctionParams {
  /** Bidding deadline: duration shorthand from now (e.g. "7d", "24h"; default "7d") or 13-digit Unix ms timestamp (NOT 10-digit Unix seconds). */
  bidDeadline?: string;
  /** Relative accept window duration after bidDeadline (e.g. "7d", "24h"; default "7d"). Must be a relative duration, not an epoch timestamp. */
  acceptWindow?: string;
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /**
   * Seller address — used as `initiatedByListId` on the mint-to-winner
   * approval so only the seller can accept the winning bid. Falls back
   * to the CLI-passed `creator` when not set.
   */
  seller?: string;
  creator?: string;
}

export function buildAuction(params: AuctionParams): any {
  params = parseBuilderInput('auction', params);
  const creator = normalizeCreatorAddress(params.creator);
  const bidDeadlineTs = durationToTimestamp(params.bidDeadline || '7d');
  const acceptEndTs = String(BigInt(bidDeadlineTs) + BigInt(parseDuration(params.acceptWindow || '7d')));
  const sellerAddr = params.seller || creator || '';

  // Mint the auction NFT (1x token 1) on settlement. The frontend
  // AuctionRegistry calls this `mintToSellerBalances`, but the actual
  // destination is set by the approval's `toListId` + the transfer
  // recipient — this function just says "create 1 new token 1".
  const mintOneTokenOneBalances = {
    manualBalances: [],
    orderCalculationMethod: {
      useOverallNumTransfers: true,
      usePerToAddressNumTransfers: false,
      usePerFromAddressNumTransfers: false,
      usePerInitiatedByAddressNumTransfers: false,
      useMerkleChallengeLeafIndex: false,
      challengeTrackerId: ''
    },
    incrementedBalances: {
      startBalances: [
        { amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FOREVER }
      ],
      incrementTokenIdsBy: '0',
      incrementOwnershipTimesBy: '0',
      durationFromTimestamp: '0',
      allowOverrideTimestamp: false,
      recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
      allowOverrideWithAnyValidToken: false,
      allowAmountScaling: false,
      maxScalingMultiplier: '0'
    }
  };

  const collectionApprovals = [
    // Mint-to-Winner — seller accepts winning bid during accept window.
    // `initiatedByListId: sellerAddr` locks acceptance to the seller.
    {
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: sellerAddr,
      approvalId: 'auction-mint-to-winner',
      ...approvalMetadata(
        'Accept Bid',
        'Seller mints the NFT directly to the winning bidder during the accept window'
      ),
      transferTimes: [{ start: bidDeadlineTs, end: acceptEndTs }],
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: mintOneTokenOneBalances,
        maxNumTransfers: {
          ...zeroMaxTransfers('auction-tracker'),
          overallMaxNumTransfers: '1'
        },
        overridesFromOutgoingApprovals: true,
        // Must be FALSE so the winning bidder's incoming payment intent
        // (their bid approval) still gets matched. Setting this true
        // would bypass the bidder's incoming approvals entirely.
        overridesToIncomingApprovals: false,
        autoDeletionOptions: {
          afterOneUse: true,
          afterOverallMaxNumTransfers: true,
          allowCounterpartyPurge: false,
          allowPurgeIfExpired: false
        }
      }
    },
    // Burn — anyone can burn, always allowed
    {
      fromListId: '!Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: 'All',
      approvalId: 'auction-burn',
      ...approvalMetadata('Burn', 'Burn the auction token'),
      transferTimes: FOREVER,
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: FOREVER,
      version: '0'
    }
  ];

  // Auctions are 1-of-1 NFTs — token-level metadata mirrors the
  // collection-level metadata. Reuse the same source for both so they
  // can't drift.
  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('auction collectionMetadata', ['name', 'image', 'description']);
  }

  return buildMsg({
    creator,
    collectionApprovals,
    standards: ['Auction'],
    collectionPermissions: frozenPermissions(),
    defaultBalances: defaultBalances(),
    invariants: {
      noCustomOwnershipTimes: true,
      maxSupplyPerId: '0',
      // Non-mint approvals (auction-burn) have no override flags, so
      // forceful post-mint transfers can be permanently locked.
      noForcefulPostMintTransfers: true,
      disablePoolCreation: true
    },
    // Auctions are 1-of-1 NFTs — no fractional denom unit needed. The
    // previous version added an alias path with `decimals: 0` which the
    // chain rejected with "denom unit decimals cannot be 0". The auction
    // doesn't need a fungible representation; the NFT itself is the only
    // tradable surface.
    aliasPathsToAdd: [],
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry([{ start: '1', end: '1' }], collectionSource, 'auction NFT')]
  });
}
