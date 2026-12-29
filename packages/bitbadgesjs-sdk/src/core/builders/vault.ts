/**
 * Vault builder — creates a MsgUniversalUpdateCollection for a backed vault token.
 * @module core/builders/vault
 */
import { parseBuilderInput } from './input-schemas.js';
import { convertToBitBadgesAddress, isAddressValid } from '../../address-converter/converter.js';
import {
  FOREVER,
  MAX_UINT64,
  BURN_ADDRESS,
  resolveCoin,
  toBaseUnits,
  parseDuration,
  buildMsg,
  buildAliasPath,
  sanitizeCosmosPathName,
  ibcBackedInvariants,
  generateAliasAddressForIBCBackedDenom,
  frozenPermissions,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  stableHashId,
  normalizeCreatorAddress
} from './shared.js';

export interface VaultParams {
  backingCoin: string; // USDC, BADGE, ATOM, OSMO
  /** Pre-hosted collection metadata URI. If provided, `name`/`image`/`description` are ignored. */
  uri?: string;
  name?: string;
  symbol?: string;
  image?: string;
  description?: string;
  dailyWithdrawLimit?: number; // max withdrawal per day (display units), 0 = unlimited
  require2fa?: string; // 2FA collection ID — if set, withdrawals require 2FA token ownership
  emergencyRecovery?: string; // bb1... recovery address for emergency migration
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

export function buildVault(params: VaultParams): any {
  params = parseBuilderInput('vault', params);
  let emergencyRecovery: string | undefined;
  if (params.emergencyRecovery !== undefined && params.emergencyRecovery !== '') {
    const converted = convertToBitBadgesAddress(params.emergencyRecovery);
    if (!converted || !converted.startsWith('bb1') || !isAddressValid(converted)) {
      throw new Error(
        `Invalid emergencyRecovery address "${params.emergencyRecovery}": expected a valid BitBadges (bb1...) or EVM (0x...) account address.`
      );
    }
    emergencyRecovery = converted;
  }
  const coin = resolveCoin(params.backingCoin);
  const backingAddr = generateAliasAddressForIBCBackedDenom(coin.denom);
  // Validate the symbol against the chain's wrapper-path regex
  // (`[a-zA-Z_{}-]+`). sanitizeCosmosPathName THROWS on a bad symbol
  // (e.g. a digit in "vUSDC9") rather than silently mangling it — the
  // default `v<coin>` is always clean, so this only fires on an explicit
  // invalid --symbol, which is exactly when the user wants a clear error.
  const symbol = sanitizeCosmosPathName(params.symbol || 'v' + coin.symbol, 'symbol');

  const collectionApprovals: any[] = [
    // Deposit (backing). `toListId` excludes the backing address itself
    // so the backing alias can't receive its own wrapper tokens (which
    // would be nonsensical and matches the frontend VaultApprovalRegistry
    // default).
    {
      fromListId: backingAddr,
      toListId: `!${backingAddr}`,
      initiatedByListId: 'All',
      approvalId: 'vault-deposit',
      ...approvalMetadata(
        'Deposit',
        'Open deposit — anyone can deposit backing coins to mint vault tokens.'
      ),
      transferTimes: FOREVER,
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      // NOTE (ticket 0436): NO overridesFrom/ToApprovals here. The
      // backing alias is a reserved protocol address; an approval that
      // overrides its outgoing approvals is a "forceful transfer that
      // bypasses user approvals from a reserved protocol address",
      // which the chain globally disallows
      // (custom-hooks ReservedProtocolAddress rule). Mirror the working
      // smart-token-deposit criteria ({mustPrioritize, allowBackedMinting})
      // — backed-minting is what authorizes the mint, not an override.
      approvalCriteria: {
        mustPrioritize: true,
        allowBackedMinting: true
      }
    },
    // Withdrawal (unbacking) — with optional daily limit and 2FA
    {
      fromListId: '!Mint',
      toListId: backingAddr,
      initiatedByListId: 'All',
      // Deterministic suffix (not Math.random) for replayable, diff-able
      // builds. The `vault-withdraw-` prefix is load-bearing: the
      // frontend's `isVaultWithdrawalTier` does
      // `approvalId.startsWith('vault-withdraw-')`, so a bare constant
      // would make the website fail to classify CLI-built vaults.
      approvalId: stableHashId('vault-withdraw', {
        backing: coin.denom,
        symbol,
        dailyWithdrawLimit: params.dailyWithdrawLimit || 0,
        require2fa: params.require2fa || '',
        emergencyRecovery: emergencyRecovery || ''
      }),
      ...approvalMetadata(
        'Withdrawal',
        'Burn vault tokens to withdraw backing coins.'
      ),
      transferTimes: FOREVER,
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      // NOTE (ticket 0436): NO overridesFrom/ToApprovals — see the
      // deposit-approval note above (reserved-protocol-address forceful-
      // transfer rule). Daily-limit + 2FA gating still apply below.
      approvalCriteria: {
        mustPrioritize: true,
        allowBackedMinting: true,
        ...(params.dailyWithdrawLimit ? {
          requireFromEqualsInitiatedBy: true,
          approvalAmounts: {
            overallApprovalAmount: '0',
            perToAddressApprovalAmount: '0',
            perFromAddressApprovalAmount: toBaseUnits(params.dailyWithdrawLimit, coin.decimals),
            perInitiatedByAddressApprovalAmount: toBaseUnits(params.dailyWithdrawLimit, coin.decimals),
            amountTrackerId: 'withdrawal-daily',
            resetTimeIntervals: {
              startTime: String(getMidnightTimestamp()),
              intervalLength: String(86400000)
            }
          }
        } : {}),
        ...(params.require2fa ? {
          mustOwnTokens: [{
            collectionId: params.require2fa,
            amountRange: { start: '1', end: MAX_UINT64 },
            ownershipTimes: FOREVER,
            tokenIds: [{ start: '1', end: '1' }],
            overrideWithCurrentTime: true,
            mustSatisfyForAllAssets: false
          }]
        } : {})
      }
    }
  ];

  // Emergency migration approval — forcefully moves all tokens to recovery address
  if (emergencyRecovery) {
    collectionApprovals.push({
      fromListId: '!Mint',
      toListId: emergencyRecovery,
      initiatedByListId: emergencyRecovery,
      approvalId: 'vault-emergency-migration',
      ...approvalMetadata(
        'Emergency Migration',
        'Emergency fund migration to a recovery address.'
      ),
      transferTimes: FOREVER,
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: true
      }
    });
  }

  const invariants = {
    ...ibcBackedInvariants(coin.denom),
    disablePoolCreation: true,
    // Match smart-token: lock forceful post-mint transfers by default so
    // `bb check` passes out of the box. When `--emergency-recovery` adds a
    // non-mint override approval, leave this false so the chain accepts it.
    noForcefulPostMintTransfers: !emergencyRecovery
  };

  // Derive the denom from the (sanitized) symbol — chain enforces
  // global denom uniqueness, so a hardcoded 'uvault' would collide
  // for any user creating more than one vault on the same chain.
  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('vault collectionMetadata', ['name', 'image', 'description']);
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
    collectionApprovals,
    standards: ['Smart Token', 'Vault'],
    invariants,
    aliasPathsToAdd: [aliasPath],
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry(FOREVER, collectionSource, 'vault token')],
    // Fully frozen — matches the FE vaultHelpers.buildVaultPermissions().
    // Critically locks canUpdateCollectionApprovals: with the old
    // baselinePermissions() the vault manager could revoke/edit the
    // withdraw approval post-deposit and trap depositor funds.
    collectionPermissions: frozenPermissions()
  });
}

/** Get next midnight UTC timestamp in ms */
function getMidnightTimestamp(): number {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setUTCHours(0, 0, 0, 0);
  if (midnight.getTime() <= now.getTime()) midnight.setUTCDate(midnight.getUTCDate() + 1);
  return midnight.getTime();
}
