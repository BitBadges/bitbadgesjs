/**
 * Bounty builder — creates a MsgUniversalUpdateCollection for a bounty escrow.
 * @module core/builders/bounty
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  MAX_UINT64,
  FOREVER,
  BURN_ADDRESS,
  resolveCoin,
  toBaseUnits,
  durationToTimestamp,
  stableHashId,
  buildMsg,
  frozenPermissions,
  defaultBalances,
  mintToBurnBalances,
  zeroAmounts,
  zeroMaxTransfers,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  normalizeCreatorAddress
} from './shared.js';

export interface BountyParams {
  /** Bounty payout amount in DISPLAY units (e.g. 1.5 for 1.5 BADGE = 1500000000 ubadge, or 10 for 10 USDC = 10000000 base units). Always display units — do NOT pass micro/base units. */
  amount: number;
  /** Payment coin symbol (BADGE, USDC, ATOM, OSMO) or canonical BitBadges denom (ubadge, ibc/...). Note: `amount` is ALWAYS interpreted in display units for this coin. */
  denom: string;
  /** Verifier address (bb1...) who votes to accept or deny the bounty. */
  verifier: string;
  /** Recipient address (bb1...) who receives the bounty payout on accept. Must differ from `submitter`. */
  recipient: string;
  /**
   * Submitter address (bb1...) — receives the refund on deny / expire.
   * Required: the chain rejects empty `to` when `overrideToWithInitiator`
   * is false (which it must be for these branches, since the verifier is
   * the initiator on deny — we want refunds to go to the submitter, not
   * to the verifier who triggers them).
   */
  submitter: string;
  /** Expiration: duration shorthand from now (e.g. "30d", "7d", "24h"; default "30d") or 13-digit Unix ms timestamp (NOT 10-digit Unix seconds). */
  expiration?: string;
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

export function buildBounty(params: BountyParams): any {
  params = parseBuilderInput('bounty', params);
  if (!params.submitter) {
    throw new Error(
      'buildBounty: --submitter is required (receives the refund on deny / expire).'
    );
  }
  if (params.submitter === params.recipient) {
    throw new Error(
      'buildBounty: --submitter and --recipient must differ. SDK validator checks accept.to !== deny.to (recipient vs submitter).'
    );
  }
  const coin = resolveCoin(params.denom);
  const baseAmount = toBaseUnits(params.amount, coin.decimals);
  const expirationTs = durationToTimestamp(params.expiration || '30d');
  // Deterministic votingChallenges proposalIds (was uniqueId — the last
  // 0405/0406 straggler). Seed on the bounty params, NOT the Date.now()-
  // based expirationTs, so identical params replay byte-identical.
  const proposalSeed = {
    amount: params.amount,
    denom: coin.denom,
    verifier: params.verifier,
    recipient: params.recipient,
    submitter: params.submitter,
    expiration: params.expiration || '30d'
  };

  const sharedTrackerId = 'bounty-settlement-tracker';

  const collectionApprovals = [
    // Accept — verifier approves, pays recipient
    {
      fromListId: 'Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: 'All',
      approvalId: 'bounty-accept',
      ...approvalMetadata(
        'Accept',
        'Verifier accepts bounty — payout to recipient'
      ),
      transferTimes: [{ start: '1', end: expirationTs }],
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: mintToBurnBalances(),
        maxNumTransfers: {
          ...zeroMaxTransfers(sharedTrackerId),
          overallMaxNumTransfers: '1'
        },
        votingChallenges: [
          {
            proposalId: stableHashId('bounty-accept', proposalSeed),
            quorumThreshold: '100',
            voters: [{ address: params.verifier, weight: '1' }]
          }
        ],
        coinTransfers: [
          {
            to: params.recipient,
            coins: [{ amount: baseAmount, denom: coin.denom }],
            overrideFromWithApproverAddress: true,
            overrideToWithInitiator: false
          }
        ],
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: true
      }
    },
    // Deny — verifier denies, refunds creator
    {
      fromListId: 'Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: 'All',
      approvalId: 'bounty-deny',
      ...approvalMetadata(
        'Deny',
        'Verifier denies bounty — refund to submitter'
      ),
      transferTimes: [{ start: '1', end: expirationTs }],
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: mintToBurnBalances(),
        maxNumTransfers: {
          ...zeroMaxTransfers(sharedTrackerId),
          overallMaxNumTransfers: '1'
        },
        votingChallenges: [
          {
            proposalId: stableHashId('bounty-deny', proposalSeed),
            quorumThreshold: '100',
            voters: [{ address: params.verifier, weight: '1' }]
          }
        ],
        coinTransfers: [
          {
            to: params.submitter,
            coins: [{ amount: baseAmount, denom: coin.denom }],
            overrideFromWithApproverAddress: true,
            overrideToWithInitiator: false
          }
        ],
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: true
      }
    },
    // Expire — anyone can trigger after expiration, refunds creator
    {
      fromListId: 'Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: 'All',
      approvalId: 'bounty-expire',
      ...approvalMetadata(
        'Expire',
        'Bounty expired — refund to submitter'
      ),
      transferTimes: [{ start: String(BigInt(expirationTs) + 1n), end: MAX_UINT64 }],
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: mintToBurnBalances(),
        maxNumTransfers: {
          ...zeroMaxTransfers(sharedTrackerId),
          overallMaxNumTransfers: '1'
        },
        coinTransfers: [
          {
            to: params.submitter,
            coins: [{ amount: baseAmount, denom: coin.denom }],
            overrideFromWithApproverAddress: true,
            overrideToWithInitiator: false
          }
        ],
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: true
      }
    }
  ];

  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('bounty collectionMetadata', ['name', 'image', 'description']);
  }

  return buildMsg({
    creator: normalizeCreatorAddress(params.creator),
    collectionApprovals,
    standards: ['Bounty'],
    collectionPermissions: frozenPermissions(),
    defaultBalances: defaultBalances(),
    invariants: {
      noCustomOwnershipTimes: true,
      maxSupplyPerId: '1',
      noForcefulPostMintTransfers: true,
      disablePoolCreation: true
    },
    // Bounty receipt is a 1-of-1 NFT-style token — no fractional denom
    // unit needed. The previous version added an alias path with
    // `decimals: 0` which the chain rejects.
    aliasPathsToAdd: [],
    mintEscrowCoinsToTransfer: [{ amount: baseAmount, denom: coin.denom }],
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry(FOREVER, collectionSource, 'bounty receipt')]
  });
}
