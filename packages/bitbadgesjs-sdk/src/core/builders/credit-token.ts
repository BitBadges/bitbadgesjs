/**
 * Credit Token builder — creates a MsgUniversalUpdateCollection for a purchasable credit/point token.
 * @module core/builders/credit-token
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  MAX_UINT128,
  FOREVER,
  resolveCoin,
  buildMsg,
  buildAliasPath,
  sanitizeCosmosPathName,
  frozenPermissions,
  defaultBalances,
  scalingBalances,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  normalizeCreatorAddress
} from './shared.js';

export interface CreditTokenParams {
  paymentDenom: string; // USDC, BADGE
  recipient: string; // bb1... payment recipient
  symbol?: string; // default "CREDIT"
  tokensPerUnit?: number; // minted base units per payment base unit, default 100
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

export function buildCreditToken(params: CreditTokenParams): any {
  params = parseBuilderInput('credit-token', params);
  const coin = resolveCoin(params.paymentDenom);
  const tokensPerUnit = params.tokensPerUnit ?? 100;
  // Same chain regex as smart-account / vault — strip non-allowed
  // characters before deriving the lowercase denom. See sanitizeCosmosPathName.
  const symbol = sanitizeCosmosPathName(params.symbol || 'CREDIT', 'symbol');

  const creditMint = {
    approvalId: 'credit-scaled',
    ...approvalMetadata(
      'Mint credits',
      'Pay the configured price to mint credit tokens at the fixed exchange rate.'
    ),
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: 'All',
    transferTimes: FOREVER,
    ownershipTimes: FOREVER,
    tokenIds: [{ start: '1', end: '1' }],
    version: '0',
    approvalCriteria: {
      predeterminedBalances: {
        ...scalingBalances(String(tokensPerUnit), MAX_UINT128),
        incrementedBalances: {
          ...scalingBalances(String(tokensPerUnit), MAX_UINT128).incrementedBalances,
          startBalances: [{ amount: String(tokensPerUnit), tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FOREVER }]
        }
      },
      coinTransfers: [
        {
          to: params.recipient,
          coins: [{ amount: '1', denom: coin.denom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        }
      ],
      overridesFromOutgoingApprovals: true,
      mustPrioritize: true
    }
  };

  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('credit-token collectionMetadata', ['name', 'image', 'description']);
  }
  const aliasPath = buildAliasPath({
    denom: 'u' + symbol.toLowerCase(),
    symbol,
    decimals: coin.decimals,
    pathMetadata: collectionSource,
    unitMetadata: collectionSource
  });

  return buildMsg({
    creator: normalizeCreatorAddress(params.creator),
    collectionApprovals: [creditMint],
    validTokenIds: [{ start: '1', end: '1' }],
    standards: ['Credit Token'],
    collectionPermissions: frozenPermissions(),
    defaultBalances: defaultBalances({ autoApproveAllIncomingTransfers: true }),
    invariants: {
      noCustomOwnershipTimes: true,
      noForcefulPostMintTransfers: true,
      disablePoolCreation: true
    },
    aliasPathsToAdd: [aliasPath],
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry([{ start: '1', end: '1' }], collectionSource, 'credit token')]
  });
}
