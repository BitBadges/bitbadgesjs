/**
 * Quests builder — creates a MsgUniversalUpdateCollection for quest reward tokens.
 * @module core/builders/quests
 */
import { concat, getBytes, hexlify, sha256, toUtf8Bytes, type BytesLike } from 'ethers';
import { parseBuilderInput } from './input-schemas.js';
import {
  FOREVER,
  BURN_ADDRESS,
  resolveCoin,
  toBaseUnits,
  buildMsg,
  baselinePermissions,
  mintToBurnBalances,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  normalizeCreatorAddress
} from './shared.js';

const MAX_MERKLE_PROOF_LENGTH = 20;
const FILL_DEFAULT_HASH_BYTES = getBytes(`0x${'00'.repeat(32)}`);
const HEX_64_RE = /^[0-9a-f]{64}$/;
const STRICT_ETH_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ETH_ADDR_RE = /^0x0{40}$/;

function sha256Bytes(data: BytesLike): Uint8Array {
  return getBytes(sha256(data));
}

/**
 * Compute a SHA-256 Merkle root and proof depth matching bitbadgeschain's
 * `CheckMerklePath` and `merkletreejs` with `fillDefaultHash: '00'.repeat(32)`.
 */
function computeQuestMerkleRoot(claimCodes: string[]): { root: string; expectedProofLength: number } {
  let layer: Uint8Array[] = claimCodes.map((code) => sha256Bytes(toUtf8Bytes(code)));
  let targetSize = 1;
  while (targetSize < layer.length) {
    targetSize *= 2;
  }
  while (layer.length < targetSize) {
    layer.push(FILL_DEFAULT_HASH_BYTES);
  }

  let depth = 0;
  while (layer.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      next.push(sha256Bytes(concat([layer[i], layer[i + 1]])));
    }
    layer = next;
    depth++;
  }

  if (depth > MAX_MERKLE_PROOF_LENGTH) {
    throw new Error(
      `Invalid quests input: computed Merkle proof length (${depth}) exceeds chain maximum (${MAX_MERKLE_PROOF_LENGTH}).`
    );
  }

  return {
    root: hexlify(layer[0]).slice(2),
    expectedProofLength: depth
  };
}

function resolveQuestMerkleChallenge(params: QuestsParams): {
  root: string;
  expectedProofLength: string;
  leafSigner: string;
} {
  const hasRoot = params.merkleRoot !== undefined;
  const hasCodes = params.claimCodes !== undefined;

  if (hasRoot && hasCodes) {
    throw new Error('Invalid quests input: provide either "merkleRoot" or "claimCodes", not both.');
  }
  if (!hasRoot && !hasCodes) {
    throw new Error(
      'Invalid quests input: a non-empty Merkle challenge root is required because chain CheckTx rejects empty roots (code 1527). Provide either "merkleRoot" (64-char SHA-256 hex) or non-empty "claimCodes".'
    );
  }

  let root: string;
  let expectedProofLength: number;

  if (hasCodes) {
    if (params.expectedProofLength !== undefined) {
      throw new Error(
        'Invalid quests input: "expectedProofLength" is computed automatically from "claimCodes". Omit it or pass "merkleRoot" instead.'
      );
    }
    const codes = params.claimCodes!;
    if (codes.length === 0) {
      throw new Error('Invalid quests input: "claimCodes" must contain at least one non-empty claim code.');
    }
    for (let i = 0; i < codes.length; i++) {
      if (codes[i].length === 0) {
        throw new Error(`Invalid quests input: "claimCodes[${i}]" must be a non-empty string.`);
      }
    }
    const computed = computeQuestMerkleRoot(codes);
    root = computed.root;
    expectedProofLength = computed.expectedProofLength;
  } else {
    const normalized = params.merkleRoot!.trim().replace(/^0x/i, '').toLowerCase();
    if (!HEX_64_RE.test(normalized)) {
      throw new Error(
        'Invalid quests input: "merkleRoot" must be a non-empty 64-character SHA-256 hex string (optional 0x prefix).'
      );
    }
    if (params.expectedProofLength !== undefined) {
      if (
        !Number.isInteger(params.expectedProofLength) ||
        params.expectedProofLength < 0 ||
        params.expectedProofLength > MAX_MERKLE_PROOF_LENGTH
      ) {
        throw new Error(
          `Invalid quests input: "expectedProofLength" must be an integer between 0 and ${MAX_MERKLE_PROOF_LENGTH}.`
        );
      }
      expectedProofLength = params.expectedProofLength;
    } else {
      expectedProofLength = 0;
    }
    root = normalized;
  }

  const leafSigner = params.leafSigner ?? '';
  if (leafSigner !== '' && (!STRICT_ETH_ADDR_RE.test(leafSigner) || ZERO_ETH_ADDR_RE.test(leafSigner))) {
    throw new Error(
      'Invalid quests input: "leafSigner" must be a valid non-zero 0x-prefixed 40-hex Ethereum address.'
    );
  }

  return {
    root,
    expectedProofLength: String(expectedProofLength),
    leafSigner
  };
}

export interface QuestsParams {
  reward: number; // display units per claim
  denom: string; // USDC, BADGE
  maxClaims: number;
  /** Precomputed 64-char SHA-256 hex Merkle root for the quest claim challenge. Provide either merkleRoot or claimCodes (not both); omitting both fails validation. */
  merkleRoot?: string;
  /** Expected Merkle proof depth (integer 0-20) when supplying merkleRoot directly. Defaults to 0. */
  expectedProofLength?: number;
  /** Plaintext claim codes used to compute a SHA-256 Merkle root and expectedProofLength automatically (matches bitbadgeschain CheckMerklePath). Provide either claimCodes or merkleRoot (not both). */
  claimCodes?: string[];
  /** Optional non-zero 0x-prefixed Ethereum address that must sign each claim leaf to prevent mempool front-running. */
  leafSigner?: string;
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

export function buildQuests(params: QuestsParams): any {
  params = parseBuilderInput('quests', params);
  if (!Number.isInteger(params.maxClaims) || params.maxClaims <= 0) {
    throw new Error('Invalid quests input: "maxClaims" must be a positive integer.');
  }
  const merkle = resolveQuestMerkleChallenge(params);
  const coin = resolveCoin(params.denom);
  const rewardBase = toBaseUnits(params.reward, coin.decimals);

  // Fixed `'quests-approval'` id matches the frontend quests.tsx page
  // which hardcodes this value when calling
  // `CollectionApprovalRegistry.questsApproval({ approvalId: 'quests-approval' })`.
  // Quests collections use a singleton claim approval (one per
  // collection), so there's no collision risk that would justify a
  // random suffix. The amountTrackerId mirrors the approvalId.
  const questApprovalId = 'quests-approval';

  const collectionApprovals = [
    // Quest claim approval
    {
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: questApprovalId,
      ...approvalMetadata(
        'Complete This Quest!',
        'Meet the criteria of the quest and earn your rewards.'
      ),
      transferTimes: FOREVER,
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: mintToBurnBalances(),
        maxNumTransfers: {
          overallMaxNumTransfers: String(params.maxClaims),
          perToAddressMaxNumTransfers: '0',
          perFromAddressMaxNumTransfers: '0',
          perInitiatedByAddressMaxNumTransfers: '0',
          amountTrackerId: questApprovalId,
          resetTimeIntervals: { startTime: '0', intervalLength: '0' }
        },
        coinTransfers: [
          {
            to: '',
            coins: [{ amount: rewardBase, denom: coin.denom }],
            overrideFromWithApproverAddress: true,
            overrideToWithInitiator: true
          }
        ],
        overridesFromOutgoingApprovals: true,
        // A quest approval MUST carry exactly one merkleChallenge with
        // maxUsesPerLeaf:1, useCreatorAddressAsLeaf:false, and a non-empty
        // SHA-256 root (chain CheckTx rejects empty roots with code 1527).
        merkleChallenges: [
          {
            root: merkle.root,
            expectedProofLength: merkle.expectedProofLength,
            useCreatorAddressAsLeaf: false,
            maxUsesPerLeaf: '1',
            uri: '',
            customData: '',
            challengeTrackerId: questApprovalId,
            leafSigner: merkle.leafSigner
          }
        ]
      }
    },
    // Burn approval
    {
      fromListId: '!Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: 'All',
      approvalId: 'burnable-approval',
      ...approvalMetadata('Burn', 'Burn quest tokens to the burn address.'),
      transferTimes: FOREVER,
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {}
    }
  ];

  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('quests collectionMetadata', ['name', 'image', 'description']);
  }

  return buildMsg({
    creator: normalizeCreatorAddress(params.creator),
    collectionApprovals,
    standards: ['Quests'],
    collectionPermissions: baselinePermissions(),
    invariants: {
      noCustomOwnershipTimes: true,
      maxSupplyPerId: '0',
      noForcefulPostMintTransfers: false,
      disablePoolCreation: false
    },
    mintEscrowCoinsToTransfer: [
      { amount: String(BigInt(rewardBase) * BigInt(params.maxClaims)), denom: coin.denom }
    ],
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry([{ start: '1', end: '1' }], collectionSource, 'quest token')]
  });
}
