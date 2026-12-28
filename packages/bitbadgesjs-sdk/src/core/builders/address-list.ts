/**
 * Address List builder — creates a MsgUniversalUpdateCollection for on-chain address lists.
 * @module core/builders/address-list
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  FOREVER,
  BURN_ADDRESS,
  buildMsg,
  baselinePermissions,
  alwaysLockedCollectionApprovalPermission,
  defaultBalances,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  normalizeCreatorAddress
} from './shared.js';

export interface AddressListParams {
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  image?: string;
  description?: string;
  manager?: string; // bb1... address that can add/remove members (defaults to creator)
  /**
   * Creator address — used as the default manager when `manager` isn't
   * specified. The CLI passes this through from `--creator`. At least one
   * of `manager` or `creator` is required so `initiatedByListId` is never
   * emitted empty on the manager-add / manager-remove approvals.
   */
  creator?: string;
}

export function buildAddressList(params: AddressListParams): any {
  params = parseBuilderInput('address-list', params);
  // Default the list manager to the creator when not explicitly set.
  // An address-list MUST have a non-empty initiatedByListId on its
  // approvals — the chain and `bb check` reject "" with "initiated by
  // list id is uninitialized" / invalid list ID — so fail fast when
  // neither `manager` nor `creator` is provided.
  const manager = (params.manager ?? '').trim();
  const creator = normalizeCreatorAddress(params.creator);
  const initiatedBy = manager || creator;
  if (!initiatedBy) {
    throw new Error(
      'Address List requires a manager or creator address. Pass `creator` or `manager` (--creator / --manager <bb1...>) so `initiatedByListId` is initialized on manager-add and manager-remove approvals.'
    );
  }
  const collectionApprovals = [
    // Manager Add — mint tokens to add addresses
    {
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: initiatedBy,
      approvalId: 'manager-add',
      ...approvalMetadata(
        'Add to List',
        'Allows the manager to add addresses by minting membership tokens'
      ),
      transferTimes: FOREVER,
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: false
      }
    },
    // Manager Remove — burn tokens to remove addresses. fromListId is
    // `'!Mint'` (NOT `'All'`) because the chain rejects `'All'` here
    // with "Mint address cannot be included in address list with other
    // addresses" (validate at msg_server_universal_update_collection.go:146).
    // The earlier skill-audit suggestion to use `'All'` was wrong; the
    // chain enforces the exclusion of Mint from address-list approvals.
    {
      fromListId: '!Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: initiatedBy,
      approvalId: 'manager-remove',
      ...approvalMetadata(
        'Remove from List',
        'Allows the manager to remove addresses by burning membership tokens'
      ),
      transferTimes: FOREVER,
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: false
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
    throw new MetadataMissingError('address-list collectionMetadata', ['name', 'image', 'description']);
  }

  return buildMsg({
    creator,
    collectionApprovals,
    standards: ['Address List'],
    manager,
    // Lock collection-approval mutations so the manager can add/remove members
    // via `manager-add` / `manager-remove` forever, without being able to add
    // backdoor public-mint or non-burn forceful-transfer approvals post-creation.
    collectionPermissions: {
      ...baselinePermissions(),
      canUpdateCollectionApprovals: [alwaysLockedCollectionApprovalPermission()]
    },
    invariants: {
      noCustomOwnershipTimes: true,
      // Explicitly false because `manager-remove` requires forceful burn of
      // membership tokens without the removed holder's signature.
      noForcefulPostMintTransfers: false,
      disablePoolCreation: true
    },
    defaultBalances: defaultBalances({ autoApproveAllIncomingTransfers: true }),
    collectionMetadata: collectionSource,
    tokenMetadata: [tokenMetadataEntry([{ start: '1', end: '1' }], collectionSource, 'list-membership token')]
  });
}
