import type { ConvertOptions, CustomType } from '@/common/base.js';
import {
  BaseNumberTypeClass,
  clonePlainForConvert,
  convertClassPropertiesAndMaintainNumberTypes,
  deepCopyPrimitives,
  getConverterFunction
} from '@/common/base.js';
import type { NumberType } from '@/common/string-numbers.js';
import { BigIntify } from '@/common/string-numbers.js';
import { AddressList } from '@/core/addressLists.js';
import { generateAlias, getAliasDerivationKeysForBadge } from '@/core/aliases.js';
import { getBalanceForIdNow } from '@/core/balances.js';
import { getMintApprovals, getNonMintApprovals, getUnhandledCollectionApprovals } from '@/core/approval-utils.js';
import { CollectionApprovalWithDetails, iCollectionApprovalWithDetails } from '@/core/approvals.js';
import {
  AliasPathWithDetails,
  CollectionInvariantsWithDetails,
  CosmosCoinWrapperPathWithDetails,
  TokenMetadata,
  UpdateHistory,
  validateCollectionMetadataUpdate,
  validateCustomDataUpdate,
  validateIsArchivedUpdate,
  validateManagerUpdate,
  validateStandardsUpdate,
  validateTokenMetadataUpdate
} from '@/core/misc.js';
import type { PermissionNameString } from '@/core/permission-utils.js';
import { getPermissionVariablesFromName } from '@/core/permission-utils.js';
import {
  ActionPermission,
  CollectionApprovalPermissionWithDetails,
  CollectionPermissionsWithDetails,
  TokenIdsActionPermission
} from '@/core/permissions.js';
import { UintRangeArray } from '@/core/uintRanges.js';
import { UserBalanceStoreWithDetails } from '@/core/userBalances.js';
import type { CollectionId, iAddressList, iCollectionInvariantsWithDetails, iCollectionMetadata, iTokenMetadata, iUintRange } from '@/interfaces/types/core.js';
import type { iCollectionPermissionsWithDetails } from '@/interfaces/types/permissions.js';
import type { iUserBalanceStoreWithDetails } from '@/interfaces/types/userBalances.js';
import type { BaseBitBadgesApi, PaginationInfo } from './base.js';
import { TransferActivityDoc } from './docs-types/activity.js';
import {
  ApprovalTrackerDoc,
  BalanceDocWithDetails,
  CollectionDoc,
  CollectionStatsDoc,
  MerkleChallengeTrackerDoc,
  TokenFloorPriceDoc,
  UtilityPageDoc
} from './docs-types/docs.js';
import type {
  BitBadgesAddress,
  iAliasPathWithDetails,
  iApprovalTrackerDoc,
  iBalanceDocWithDetails,
  iClaimDetails,
  iCollectionDoc,
  iCollectionStatsDoc,
  iCosmosCoinWrapperPathWithDetails,
  iMerkleChallengeTrackerDoc,
  iTokenFloorPriceDoc,
  iTransferActivityDoc,
  iUtilityPageDoc,
  NativeAddress
} from './docs-types/interfaces.js';
import {
  CollectionMetadataDetails,
  TokenMetadataDetails
} from './metadata/tokenMetadata.js';

import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import { ClaimDetails } from '@/core/approvals.js';
import { assertValidModelPayload } from './validateModelPayload.js';
import type { iGetCollectionsPayload } from './requests/collections.js';
export type { iGetCollectionsPayload };
import {
  CollectionViewKey,
  FilterTokensInCollectionSuccessResponse,
  GetAdditionalCollectionDetailsPayload,
  GetBalanceByAddressSuccessResponse,
  GetCollectionRequestBody,
  GetMetadataForCollectionPayload,
  GetOwnersSuccessResponse,
  GetTokenActivitySuccessResponse,
  iFilterTokensInCollectionPayload,
  iFilterTokensInCollectionSuccessResponse,
  iGetBalanceByAddressPayload,
  iGetBalanceByAddressSuccessResponse,
  iGetOwnersPayload,
  iGetOwnersSuccessResponse,
  iGetTokenActivityPayload,
  iGetTokenActivitySuccessResponse,
  iRefreshMetadataPayload,
  iRefreshMetadataSuccessResponse,
  iRefreshStatusSuccessResponse,
  MetadataFetchOptions,
  RefreshMetadataSuccessResponse,
  RefreshStatusSuccessResponse
} from './requests/collections.js';
import { BitBadgesApiRoutes } from './requests/routes.js';
import type { iStandardsInfo } from './standards-info.js';
import {
  type BigIntInterval,
  buildFirstMatchIntervalIndex,
  findFirstMatchSegment,
  resolveViewDocs,
  subtractSortedBigIntIntervals
} from './viewUtils.js';

const NEW_COLLECTION_ID = '0';

/**
 * @category Interfaces
 */
export interface iBitBadgesCollection<T extends NumberType> extends iCollectionDoc<T> {
  /** The collection approvals for this collection, with off-chain metadata populated. */
  collectionApprovals: iCollectionApprovalWithDetails<T>[];
  /** The collection permissions for this collection, with off-chain metadata populated. */
  collectionPermissions: iCollectionPermissionsWithDetails<T>;

  /** The collection metadata for this collection, with off-chain metadata populated. */
  collectionMetadata: iCollectionMetadata;
  /** The token metadata for this collection, with off-chain metadata populated. */
  tokenMetadata: iTokenMetadata<T>[];

  /** The default balances for users upon genesis, with off-chain metadata populated. */
  defaultBalances: iUserBalanceStoreWithDetails<T>;
  /** The fetched activity for this collection. Returned collections will only fetch the current page. Use the pagination to fetch more. To be used in conjunction with views. */
  activity: iTransferActivityDoc<T>[];
  /** The fetched owners of this collection. Returned collections will only fetch the current page. Use the pagination to fetch more. To be used in conjunction with views. */
  owners: iBalanceDocWithDetails<T>[];
  /** The fetched merkle challenge trackers for this collection. Returned collections will only fetch the current page. Use the pagination to fetch more. To be used in conjunction with views. */
  challengeTrackers: iMerkleChallengeTrackerDoc<T>[];
  /** The fetched approval trackers for this collection. Returned collections will only fetch the current page. Use the pagination to fetch more. To be used in conjunction with views. */
  approvalTrackers: iApprovalTrackerDoc<T>[];

  /** The listings for this collection. */
  listings: iUtilityPageDoc<T>[];

  /** The token IDs in this collection that are marked as NSFW. */
  nsfw?: iCollectionNSFW<T>;
  /** The token IDs in this collection that have been reported. */
  reported?: iCollectionNSFW<T>;

  /** The views for this collection and their pagination Doc. Views will only include the doc _ids. Use the pagination to fetch more. For example, if you want to fetch the activity for a view, you would use the view's pagination to fetch the doc _ids, then use the corresponding activity array to find the matching docs. */
  views: {
    [viewId: string]:
      | {
          ids: string[];
          type: string;
          pagination: PaginationInfo;
        }
      | undefined;
  };

  /** Details about any off-chain claims for this collection. Only applicable when outsourced to BitBadges. */
  claims: iClaimDetails<T>[];

  /** The stats for this collection. */
  stats?: iCollectionStatsDoc<T>;

  /** The floor prices for this collection. */
  tokenFloorPrices?: iTokenFloorPriceDoc<T>[];

  /** The IBC wrapper paths for the collection, with off-chain metadata populated. */
  cosmosCoinWrapperPaths: iCosmosCoinWrapperPathWithDetails<T>[];

  /** The alias (non-wrapping) paths for the collection, with off-chain metadata populated. */
  aliasPaths: iAliasPathWithDetails<T>[];

  /** Collection-level invariants with EVM query challenge metadata populated (WithDetails). */
  invariants: iCollectionInvariantsWithDetails<T>;

  /**
   * Standards conformance results for this collection. Populated by the indexer
   * after evaluating each declared standard (e.g. NFTMarketplace, NFTPricingDenom)
   * against the on-chain collection state. Conformance is deterministic, so the
   * indexer recomputes on each fetch rather than caching.
   *
   * The key is the standard name (e.g. "NFTMarketplace"); the value is a
   * `{ conforms, errors?, warnings? }` object where `errors` lists rule
   * violations that cause `conforms` to be false, and `warnings` lists soft
   * advisories that do not affect conformance.
   */
  standardsConformance?: {
    [standardName: string]: {
      conforms: boolean;
      errors?: string[];
      warnings?: string[];
    };
  };

  /**
   * Per-standard core-details object attached by the indexer. Companion to
   * `standardsConformance`. Only contains data that requires an extra fetch
   * (e.g. an escrow balance) or is a derived status enum — does NOT duplicate
   * data already on the collection doc (approvals, metadata, amounts), which
   * is derivable client-side.
   */
  standardsInfo?: iStandardsInfo;
}

/**
 * @category Collections
 */
export interface iCollectionNSFW<T extends NumberType> {
  tokenIds: UintRangeArray<T>;
  reason: string;
}

/**
 * BitBadgesCollection is the type for collections returned by the BitBadges API. It extends the base CollectionDoc type
 * and adds additional accompanying Docrmation such as metadata, activity, balances, preferred chain, etc.
 *
 * @category Collections
 */
export class BitBadgesCollection<T extends NumberType>
  extends CollectionDoc<T>
  implements iBitBadgesCollection<T>, CustomType<BitBadgesCollection<T>>
{
  collectionApprovals: CollectionApprovalWithDetails<T>[];
  collectionPermissions: CollectionPermissionsWithDetails<T>;
  defaultBalances: UserBalanceStoreWithDetails<T>;

  collectionMetadata: CollectionMetadataDetails<T>;
  tokenMetadata: TokenMetadataDetails<T>[];
  activity: TransferActivityDoc<T>[];
  owners: BalanceDocWithDetails<T>[];
  challengeTrackers: MerkleChallengeTrackerDoc<T>[];
  approvalTrackers: ApprovalTrackerDoc<T>[];

  listings: UtilityPageDoc<T>[];

  claims: ClaimDetails<T>[];

  nsfw?: { tokenIds: UintRangeArray<T>; reason: string };
  reported?: { tokenIds: UintRangeArray<T>; reason: string };

  views: {
    [viewId: string]:
      | {
          ids: string[];
          type: string;
          pagination: PaginationInfo;
        }
      | undefined;
  };

  stats?: CollectionStatsDoc<T>;

  tokenFloorPrices?: iTokenFloorPriceDoc<T>[] | undefined;

  cosmosCoinWrapperPaths: CosmosCoinWrapperPathWithDetails<T>[];

  aliasPaths: AliasPathWithDetails<T>[];

  invariants: CollectionInvariantsWithDetails<T>;

  standardsConformance?: {
    [standardName: string]: {
      conforms: boolean;
      errors?: string[];
      warnings?: string[];
    };
  };

  standardsInfo?: iStandardsInfo;

  constructor(data: iBitBadgesCollection<T>) {
    super(data);
    this.invariants = new CollectionInvariantsWithDetails(data.invariants);
    this.collectionApprovals = data.collectionApprovals.map((collectionApproval) => new CollectionApprovalWithDetails(collectionApproval));
    this.collectionPermissions = new CollectionPermissionsWithDetails(data.collectionPermissions);
    this.defaultBalances = new UserBalanceStoreWithDetails(data.defaultBalances);
    this.collectionMetadata = new CollectionMetadataDetails(data.collectionMetadata);
    this.tokenMetadata = data.tokenMetadata.map((x) => new TokenMetadataDetails(x));
    this.activity = data.activity.map((activityItem) => new TransferActivityDoc(activityItem));
    this.owners = data.owners.map((balance) => new BalanceDocWithDetails(balance));
    this.challengeTrackers = data.challengeTrackers.map((merkleChallenge) => new MerkleChallengeTrackerDoc(merkleChallenge));
    this.approvalTrackers = data.approvalTrackers.map((approvalTracker) => new ApprovalTrackerDoc(approvalTracker));
    this.listings = data.listings.map((listing) => new UtilityPageDoc(listing));
    this.nsfw = data.nsfw ? { ...data.nsfw, tokenIds: UintRangeArray.From(data.nsfw.tokenIds) } : undefined;
    this.reported = data.reported ? { ...data.reported, tokenIds: UintRangeArray.From(data.reported.tokenIds) } : undefined;
    this.views = data.views;
    this.claims = data.claims.map((x) => new ClaimDetails(x));
    this.stats = data.stats ? new CollectionStatsDoc(data.stats) : undefined;
    this.tokenFloorPrices = data.tokenFloorPrices?.map((x) => new TokenFloorPriceDoc(x));
    this.cosmosCoinWrapperPaths = data.cosmosCoinWrapperPaths.map((x) => new CosmosCoinWrapperPathWithDetails(x));
    this.aliasPaths = data.aliasPaths.map((x) => new AliasPathWithDetails(x));
    this.standardsConformance = data.standardsConformance;
    this.standardsInfo = data.standardsInfo;
  }

  getNumberFieldNames(): string[] {
    return [...super.getNumberFieldNames()];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): BitBadgesCollection<U> {
    if (this.constructor !== BitBadgesCollection || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as BitBadgesCollection<U>;
    }
    const isBigIntTarget = convertFunction === BigIntify;
    if (isBigIntTarget && typeof this.createdBlock === 'bigint') {
      return this.clone() as unknown as BitBadgesCollection<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);

    const copyNsfwConvert = (src: { tokenIds: UintRangeArray<T>; reason: string }): { tokenIds: UintRangeArray<U>; reason: string } => {
      const copy: Record<string, any> = {};
      for (const key in src) {
        if (!Object.prototype.hasOwnProperty.call(src, key) || key === 'tokenIds') continue;
        const v = (src as any)[key];
        if (v !== undefined && typeof v !== 'function') copy[key] = clonePlainForConvert(v);
      }
      copy.tokenIds =
        src.tokenIds?.constructor === UintRangeArray
          ? src.tokenIds.convert(convertFunction)
          : UintRangeArray.From(src.tokenIds).convert(convertFunction);
      return copy as { tokenIds: UintRangeArray<U>; reason: string };
    };

    const out = Object.create(BitBadgesCollection.prototype) as BitBadgesCollection<U>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.collectionMetadata = (
      this.collectionMetadata?.constructor === CollectionMetadataDetails
        ? this.collectionMetadata
        : new CollectionMetadataDetails(this.collectionMetadata)
    ).convert(convertFunction);
    out.tokenMetadata = this.tokenMetadata.map((x) =>
      (x?.constructor === TokenMetadataDetails ? x : new TokenMetadataDetails(x)).convert(convertFunction)
    );
    out.customData = this.customData;
    out.manager = this.manager;
    out.collectionPermissions = (
      this.collectionPermissions?.constructor === CollectionPermissionsWithDetails
        ? this.collectionPermissions
        : new CollectionPermissionsWithDetails(this.collectionPermissions)
    ).convert(convertFunction);
    out.collectionApprovals = this.collectionApprovals.map((x) =>
      (x?.constructor === CollectionApprovalWithDetails ? x : new CollectionApprovalWithDetails(x)).convert(convertFunction)
    );
    out.standards = Array.isArray(this.standards) ? this.standards.slice() : clonePlainForConvert(this.standards);
    out.verifiedStandards = Array.isArray(this.verifiedStandards) ? this.verifiedStandards.slice() : [];
    out.isArchived = this.isArchived;
    out.defaultBalances = (
      this.defaultBalances?.constructor === UserBalanceStoreWithDetails
        ? this.defaultBalances
        : new UserBalanceStoreWithDetails(this.defaultBalances)
    ).convert(convertFunction);
    out.createdBy = this.createdBy;
    out.createdBlock = convNum(this.createdBlock);
    out.createdTimestamp = convNum(this.createdTimestamp) as any;
    out.updateHistory = this.updateHistory.map((x) => (x?.constructor === UpdateHistory ? x : new UpdateHistory(x)).convert(convertFunction));
    out.mintEscrowAddress = this.mintEscrowAddress;
    out.validTokenIds =
      this.validTokenIds?.constructor === UintRangeArray
        ? this.validTokenIds.convert(convertFunction)
        : UintRangeArray.From(this.validTokenIds).convert(convertFunction);
    out.cosmosCoinWrapperPaths = this.cosmosCoinWrapperPaths.map((x) =>
      (x?.constructor === CosmosCoinWrapperPathWithDetails ? x : new CosmosCoinWrapperPathWithDetails(x)).convert(convertFunction)
    );
    out.aliasPaths = this.aliasPaths.map((x) =>
      (x?.constructor === AliasPathWithDetails ? x : new AliasPathWithDetails(x)).convert(convertFunction)
    );
    out.invariants = (
      this.invariants?.constructor === CollectionInvariantsWithDetails
        ? this.invariants
        : new CollectionInvariantsWithDetails(this.invariants)
    ).convert(convertFunction);
    out.activity = this.activity.map((x) => (x?.constructor === TransferActivityDoc ? x : new TransferActivityDoc(x)).convert(convertFunction));
    out.owners = this.owners.map((x) => (x?.constructor === BalanceDocWithDetails ? x : new BalanceDocWithDetails(x)).convert(convertFunction));
    out.challengeTrackers = this.challengeTrackers.map((x) =>
      (x?.constructor === MerkleChallengeTrackerDoc ? x : new MerkleChallengeTrackerDoc(x)).convert(convertFunction)
    );
    out.approvalTrackers = this.approvalTrackers.map((x) =>
      (x?.constructor === ApprovalTrackerDoc ? x : new ApprovalTrackerDoc(x)).convert(convertFunction)
    );
    out.listings = this.listings.map((x) => (x?.constructor === UtilityPageDoc ? x : new UtilityPageDoc(x)).convert(convertFunction));
    out.nsfw = this.nsfw ? copyNsfwConvert(this.nsfw) : undefined;
    out.reported = this.reported ? copyNsfwConvert(this.reported) : undefined;
    out.views = clonePlainForConvert(this.views);
    out.claims = this.claims.map((x) => (x?.constructor === ClaimDetails ? x : new ClaimDetails(x)).convert(convertFunction));
    out.stats = this.stats
      ? (this.stats.constructor === CollectionStatsDoc ? this.stats : new CollectionStatsDoc(this.stats)).convert(convertFunction)
      : undefined;
    out.tokenFloorPrices = this.tokenFloorPrices
      ? this.tokenFloorPrices.map((x) =>
          (x?.constructor === TokenFloorPriceDoc ? (x as TokenFloorPriceDoc<T>) : new TokenFloorPriceDoc(x)).convert(convertFunction)
        )
      : undefined;
    out.standardsConformance = this.standardsConformance !== undefined ? clonePlainForConvert(this.standardsConformance) : undefined;
    out.standardsInfo = this.standardsInfo !== undefined ? clonePlainForConvert(this.standardsInfo) : undefined;
    return out;
  }

  clone(): BitBadgesCollection<T> {
    if (this.constructor !== BitBadgesCollection) {
      return super.clone() as BitBadgesCollection<T>;
    }
    const copyNsfwClone = (src: { tokenIds: UintRangeArray<T>; reason: string }): { tokenIds: UintRangeArray<T>; reason: string } => {
      const copy: Record<string, any> = {};
      for (const key in src) {
        if (!Object.prototype.hasOwnProperty.call(src, key) || key === 'tokenIds') continue;
        copy[key] = deepCopyPrimitives((src as any)[key]);
      }
      copy.tokenIds = src.tokenIds?.constructor === UintRangeArray ? src.tokenIds.clone() : UintRangeArray.From(src.tokenIds);
      return copy as { tokenIds: UintRangeArray<T>; reason: string };
    };

    const out = Object.create(BitBadgesCollection.prototype) as BitBadgesCollection<T>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.collectionMetadata =
      this.collectionMetadata?.constructor === CollectionMetadataDetails
        ? this.collectionMetadata.clone()
        : new CollectionMetadataDetails(deepCopyPrimitives(this.collectionMetadata));
    out.tokenMetadata = this.tokenMetadata.map((x) =>
      x?.constructor === TokenMetadataDetails ? x.clone() : new TokenMetadataDetails(deepCopyPrimitives(x))
    );
    out.customData = this.customData;
    out.manager = this.manager;
    out.collectionPermissions =
      this.collectionPermissions?.constructor === CollectionPermissionsWithDetails
        ? this.collectionPermissions.clone()
        : new CollectionPermissionsWithDetails(deepCopyPrimitives(this.collectionPermissions));
    out.collectionApprovals = this.collectionApprovals.map((x) =>
      x?.constructor === CollectionApprovalWithDetails ? x.clone() : new CollectionApprovalWithDetails(deepCopyPrimitives(x))
    );
    out.standards = Array.isArray(this.standards) ? this.standards.slice() : deepCopyPrimitives(this.standards);
    out.verifiedStandards = Array.isArray(this.verifiedStandards) ? this.verifiedStandards.slice() : [];
    out.isArchived = this.isArchived;
    out.defaultBalances =
      this.defaultBalances?.constructor === UserBalanceStoreWithDetails
        ? this.defaultBalances.clone()
        : new UserBalanceStoreWithDetails(deepCopyPrimitives(this.defaultBalances));
    out.createdBy = this.createdBy;
    out.createdBlock = this.createdBlock;
    out.createdTimestamp = this.createdTimestamp;
    out.updateHistory = this.updateHistory.map((x) => (x?.constructor === UpdateHistory ? x.clone() : new UpdateHistory(deepCopyPrimitives(x))));
    out.mintEscrowAddress = this.mintEscrowAddress;
    out.validTokenIds = this.validTokenIds?.constructor === UintRangeArray ? this.validTokenIds.clone() : UintRangeArray.From(this.validTokenIds);
    out.cosmosCoinWrapperPaths = this.cosmosCoinWrapperPaths.map((x) =>
      x?.constructor === CosmosCoinWrapperPathWithDetails
        ? (x.clone() as CosmosCoinWrapperPathWithDetails<T>)
        : new CosmosCoinWrapperPathWithDetails(deepCopyPrimitives(x))
    );
    out.aliasPaths = this.aliasPaths.map((x) =>
      x?.constructor === AliasPathWithDetails ? (x.clone() as AliasPathWithDetails<T>) : new AliasPathWithDetails(deepCopyPrimitives(x))
    );
    out.invariants =
      this.invariants?.constructor === CollectionInvariantsWithDetails
        ? (this.invariants.clone() as CollectionInvariantsWithDetails<T>)
        : new CollectionInvariantsWithDetails(deepCopyPrimitives(this.invariants));
    out.activity = this.activity.map((x) =>
      x?.constructor === TransferActivityDoc ? (x.clone() as TransferActivityDoc<T>) : new TransferActivityDoc(deepCopyPrimitives(x))
    );
    out.owners = this.owners.map((x) => (x?.constructor === BalanceDocWithDetails ? x.clone() : new BalanceDocWithDetails(deepCopyPrimitives(x))));
    out.challengeTrackers = this.challengeTrackers.map((x) =>
      x?.constructor === MerkleChallengeTrackerDoc ? x.clone() : new MerkleChallengeTrackerDoc(deepCopyPrimitives(x))
    );
    out.approvalTrackers = this.approvalTrackers.map((x) =>
      x?.constructor === ApprovalTrackerDoc ? x.clone() : new ApprovalTrackerDoc(deepCopyPrimitives(x))
    );
    out.listings = this.listings.map((x) => (x?.constructor === UtilityPageDoc ? x.clone() : new UtilityPageDoc(deepCopyPrimitives(x))));
    out.nsfw = this.nsfw ? copyNsfwClone(this.nsfw) : undefined;
    out.reported = this.reported ? copyNsfwClone(this.reported) : undefined;
    out.views = deepCopyPrimitives(this.views);
    out.claims = this.claims.map((x) => (x?.constructor === ClaimDetails ? x.clone() : new ClaimDetails(deepCopyPrimitives(x))));
    out.stats = this.stats
      ? this.stats.constructor === CollectionStatsDoc
        ? (this.stats.clone() as CollectionStatsDoc<T>)
        : new CollectionStatsDoc(deepCopyPrimitives(this.stats))
      : undefined;
    out.tokenFloorPrices = this.tokenFloorPrices
      ? this.tokenFloorPrices.map((x) =>
          x?.constructor === TokenFloorPriceDoc ? (x as TokenFloorPriceDoc<T>).clone() : new TokenFloorPriceDoc(deepCopyPrimitives(x))
        )
      : undefined;
    out.standardsConformance = this.standardsConformance !== undefined ? deepCopyPrimitives(this.standardsConformance) : undefined;
    out.standardsInfo = this.standardsInfo !== undefined ? deepCopyPrimitives(this.standardsInfo) : undefined;
    return out;
  }

  /**
   * Get the cached collection metadata. This is the fetched metadata, not the timeline values.
   *
   * @example
   * ```ts
   * import type { BitBadgesCollection } from 'bitbadges';
   * // A collection already fetched through BitBadgesAPI.
   * declare const collection: BitBadgesCollection<bigint>;
   * const metadata = collection.getCollectionMetadata()
   * const metadataImage = metadata?.image
   * ```
   */
  getCollectionMetadata() {
    return this.collectionMetadata.metadata;
  }

  getCollectionMetadataDetails() {
    return this.collectionMetadata;
  }

  /**
   * Gets the token metadata at a specific time (Date.now() by default).
   *
   * This gets the timeline value. For the actual fetched value, use `getTokenMetadataForTokenId()` instead.
   */
  getTokenMetadata() {
    return this.tokenMetadata;
  }

  /**
   * Get the metadata for a specific token ID. This is the fetched metadata, not the timeline values.
   *
   * This only returns the metadata object (name, image, etc.) and not the URI or other accompanying details.
   * For those, use getTokenMetadataDetails.
   *
   * @example
   * ```ts
   * import type { BitBadgesCollection } from 'bitbadges';
   * // A collection already fetched through BitBadgesAPI.
   * declare const collection: BitBadgesCollection<bigint>;
   * const tokenId = 123n
   * const metadata = collection.getTokenMetadataForTokenId(tokenId)
   * const metadataImage = metadata?.image
   * ```
   */
  getTokenMetadataForTokenId(tokenId: T) {
    return TokenMetadataDetails.getMetadataForTokenId(tokenId, this.getTokenMetadata());
  }

  /**
   * Gets the details for a specific token ID. This includes the metadata, URI, and custom data.
   *
   * If you only want the metadata, use getTokenMetadata, or you can access it via result.metadata.
   */
  getTokenMetadataDetails(tokenId: T) {
    return TokenMetadataDetails.getMetadataDetailsForTokenId(tokenId, this.getTokenMetadata());
  }

  /**
   * Gets a UintRangeArray of 1 - Max Token ID for the collection (i.e. [{ start: 1n, end: maxTokenId }]).
   */
  getTokenIdRange() {
    return UintRangeArray.From([{ start: 1n, end: this.getMaxTokenId() }]);
  }

  /**
   * Gets default display currency, if set. Defaults to ubadge.
   */
  getDefaultDisplayCurrency() {
    return (
      this.standards
        ?.find((x) => x.startsWith('NFTPricingDenom:') || x.startsWith('DefaultDisplayCurrency:'))
        ?.split(':')
        .slice(1)
        .join(':') ?? 'ubadge'
    );
  }

  /**
   * Checks if collection has the NFT marketplace standard (accepts both new 'NFTMarketplace' and legacy 'Tradable' names).
   */
  hasNFTMarketplaceStandard() {
    return this.standards?.some((s) => s === 'NFTMarketplace' || s === 'Tradable') ?? false;
  }

  private getBalanceInfoHelper(address: NativeAddress, throwIfNotFound = true) {
    const convertedAddress = address === 'Mint' || address === 'Total' ? address : convertToBitBadgesAddress(address);
    const owner = this.owners.find((x) => x.bitbadgesAddress === convertedAddress);
    if (!owner && throwIfNotFound)
      throw new Error(`Owner not found for address ${address}. Balance not fetched yet. Missing doc for '${address}' in owners.`);

    return owner;
  }

  /**
   * Gets the balance document for a specific address from the cached owners array. Returns undefined if not fetched yet.
   * The balance document includes the balances, outgoing approvals, and other details. Use getBalances to only get the balances.
   *
   * @remarks
   * This does not fetch the balance from the API. It only returns the cached balance. To fetch the balance, this
   * can either be done directly, or if the collection balances are indexable
   * then the balances can also be fetched via the views and / or the other fetch methods.
   *
   * @example
   * ```ts
   * import type { BitBadgesCollection } from 'bitbadges';
   * // A collection already fetched through BitBadgesAPI.
   * declare const collection: BitBadgesCollection<bigint>;
   * const address = 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue'
   * const balance = collection.getBalanceInfo(address)
   * console.log(balance?.balances)
   * console.log(balance?.outgoingApprovals)
   * ```
   */
  getBalanceInfo(address: string) {
    return this.getBalanceInfoHelper(address, false);
  }

  /**
   * Wrapper for {@link getBalanceInfo} that throws an error if the balance is not found in the document.
   */
  mustGetBalanceInfo(address: string) {
    return this.getBalanceInfoHelper(address, true) as BalanceDocWithDetails<T>;
  }

  /**
   * Gets the balances for a specific address from the cached owners array. Returns undefined if not fetched yet.
   * This returns the balances only, not the other details. Use getBalanceInfo to get the other details for a user balance store
   * (approvals, etc.).
   *
   * @remarks
   * This does not fetch the balance from the API. It only returns the cached balance. To fetch the balance, this
   * can either be done directly, or if the collection balances are indexable (i.e. balances type is anything but Off-Chain - Non-Indexed),
   * then the balances can also be fetched via the views and / or the other fetch methods.
   *
   * @example
   * ```ts
   * import type { BitBadgesCollection } from 'bitbadges';
   * // A collection already fetched through BitBadgesAPI.
   * declare const collection: BitBadgesCollection<bigint>;
   * const address = 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue'
   * const balances = collection.getBalances(address)
   * console.log(balances)
   * ```
   */
  getBalances(address: string) {
    return this.getBalanceInfo(address)?.balances;
  }

  /**
   * Wrapper for {@link getBalances} that throws an error if the balance is not found in the document.
   */
  mustGetBalances(address: string) {
    return this.mustGetBalanceInfo(address).balances;
  }

  /**
   * Returns the balance amount for a specific token ID at the current time for a given address.
   * Uses the cached balance data. Returns 0 if no balance info is found.
   *
   * @param address - The address to look up.
   * @param tokenId - The token ID to look up.
   */
  getBalanceAmountForToken(address: string, tokenId: T): T {
    const balances = this.getBalances(address);
    if (!balances) return getConverterFunction(tokenId)(0n) as T;
    return getBalanceForIdNow(tokenId, balances);
  }

  /**
   * Gets the maximum token ID for the collection. Checks both the circulating supplys + genesis default balances.
   *
   * Precondition: The Total balance must be fetched.
   */
  getMaxTokenId(): bigint {
    let maxTokenId = 0n;
    for (let i = 0; i < this.validTokenIds.length; i++) {
      const end = BigInt(this.validTokenIds[i].end);
      if (end > maxTokenId) {
        maxTokenId = end;
      }
    }

    return maxTokenId;
  }

  /**
   * For a metadata fetch request, prune the request to only request the metadata that is not already fetched.
   *
   * @example
   * ```ts
   * import type { BitBadgesCollection } from 'bitbadges';
   * // A collection already fetched through BitBadgesAPI.
   * declare const collection: BitBadgesCollection<bigint>;
   * const metadataToFetch = collection.pruneMetadataToFetch({ tokenIds: [1n, 2n, 3n], uris: ['ipfs://...'] })
   * console.log(metadataToFetch)
   * ```
   */
  pruneMetadataToFetch(metadataToFetch: MetadataFetchOptions) {
    return pruneMetadataToFetch(this, metadataToFetch);
  }

  /**
   * Validates if a state transition (old permissions -> new permissions) is valid. Must not update any
   * permanently frozen permissions.
   *
   * Wrapper for {@link CollectionPermissionsWithDetails.validateUpdate}.
   *
   * @see [Permissions Docs](https://docs.bitbadges.io/token-standard/concepts/permissions)
   *
   * @remarks
   * This is validating the updatability of the permissions. To validate whether a permission is executable,
   * use the checkCan* functions.
   */
  validatePermissionsUpdate(newPermissions: CollectionPermissionsWithDetails<T>): Error | null {
    const result = CollectionPermissionsWithDetails.validateUpdate(this.collectionPermissions, newPermissions);
    return result;
  }

  /**
   * Validates if a single permission type is updated correctly. Cannot edit anything permanently frozen.
   *
   * This is validating the updatability of the permissions. To validate whether a permission is executable,
   * use the checkCan* functions.
   *
   * @see [Permissions Docs](https://docs.bitbadges.io/token-standard/concepts/permissions)
   */
  validatePermissionUpdate(permissionName: PermissionNameString, newPermissions: any[]): Error | null {
    const { validatePermissionUpdateFunction } = getPermissionVariablesFromName(permissionName);
    const oldPermissions = this.collectionPermissions[permissionName as keyof CollectionPermissionsWithDetails<T>];
    const result: Error | null = validatePermissionUpdateFunction(oldPermissions, newPermissions);
    return result;
  }

  /**
   * Validates if a state transition (old approvals -> new approvals) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link CollectionApprovalWithDetails.validateUpdate}.
   */
  validateCollectionApprovalsUpdate(newApprovals: CollectionApprovalWithDetails<T>[]): Error | null {
    const result = CollectionApprovalWithDetails.validateUpdate(
      this.collectionApprovals,
      newApprovals,
      this.collectionPermissions.canUpdateCollectionApprovals
    );
    return result;
  }

  /**
   * Validates if a state transition (old token metadata -> new token metadata) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link validateTokenMetadataUpdate}.
   */
  validateTokenMetadataUpdate(newTokenMetadata: iTokenMetadata<T>[]): Error | null {
    const oldTokenMetadata = this.tokenMetadata.map((x) => new TokenMetadata({ uri: x.uri, tokenIds: x.tokenIds, customData: x.customData }));
    const newTokenMetadataConverted = newTokenMetadata.map((x) => new TokenMetadata(x));
    return validateTokenMetadataUpdate(oldTokenMetadata, newTokenMetadataConverted, this.collectionPermissions.canUpdateTokenMetadata);
  }

  /**
   * Validates if a state transition (old custom data -> new custom data) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link validateCustomDataUpdate}.
   */
  validateCustomDataUpdate(newCustomData: string): Error | null {
    return validateCustomDataUpdate(this.customData, newCustomData, this.collectionPermissions.canUpdateCustomData);
  }

  /**
   * Validates if a state transition (old standards -> new standards) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link validateStandardsUpdate}.
   */
  validateStandardsUpdate(newStandards: string[]): Error | null {
    return validateStandardsUpdate(this.standards, newStandards, this.collectionPermissions.canUpdateStandards);
  }

  /**
   * Validates if a state transition (old isArchived -> new isArchived) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link validateIsArchivedUpdate}.
   */
  validateIsArchivedUpdate(newIsArchived: boolean): Error | null {
    return validateIsArchivedUpdate(this.isArchived, newIsArchived, this.collectionPermissions.canArchiveCollection);
  }

  /**
   * Validates if a state transition (old manager -> new manager) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link validateManagerUpdate}.
   */
  validateManagerUpdate(newManager: BitBadgesAddress): Error | null {
    return validateManagerUpdate(this.manager, newManager, this.collectionPermissions.canUpdateManager);
  }

  /**
   * Validates if a state transition (old collection metadata -> new collection metadata) is valid, given the current state of the collection and its permissions.
   *
   * Wrapper for {@link validateCollectionMetadataUpdate}.
   */
  validateCollectionMetadataUpdate(newCollectionMetadata: iCollectionMetadata): Error | null {
    const oldCollectionMetadata = { uri: this.collectionMetadata.uri, customData: this.collectionMetadata.customData };
    return validateCollectionMetadataUpdate(oldCollectionMetadata, newCollectionMetadata, this.collectionPermissions.canUpdateCollectionMetadata);
  }

  /**
   * Checks if this permission is executable at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanDeleteCollection(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canDeleteCollection.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanArchiveCollection(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canArchiveCollection.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanUpdateManager(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canUpdateManager.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanUpdateStandards(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canUpdateStandards.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }
  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanUpdateCustomData(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canUpdateCustomData.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }
  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanUpdateCollectionMetadata(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canUpdateCollectionMetadata.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }
  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link TimedUpdatePermission.check}.
   */
  checkCanUpdateValidTokenIds(tokenIds: iUintRange<T>[], time?: NumberType) {
    return TokenIdsActionPermission.check(
      tokenIds.map((x) => {
        return { tokenIds: UintRangeArray.From([x]).convert(BigIntify) };
      }),
      this.collectionPermissions.canUpdateValidTokenIds.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }
  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   */
  checkCanUpdateTokenMetadata(tokenIds: iUintRange<T>[], time?: NumberType) {
    return TokenIdsActionPermission.check(
      tokenIds.map((x) => ({
        tokenIds: UintRangeArray.From([x]).convert(BigIntify)
      })),
      this.collectionPermissions.canUpdateTokenMetadata.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Checks if this permission is executable for the provided values at a specific time (Date.now() by default).
   *
   * Wrapper for {@link CollectionApprovalPermission.check}.
   */
  checkCanUpdateCollectionApprovals(
    details: {
      timelineTimes: iUintRange<NumberType>[];
      tokenIds: iUintRange<NumberType>[];
      ownershipTimes: iUintRange<NumberType>[];
      transferTimes: iUintRange<NumberType>[];
      toList: iAddressList;
      fromList: iAddressList;
      initiatedByList: iAddressList;
      approvalIdList: iAddressList;
      amountTrackerIdList: iAddressList;
      challengeTrackerIdList: iAddressList;
    }[],
    time?: NumberType
  ) {
    return CollectionApprovalPermissionWithDetails.check(
      details.map((x) => {
        return {
          ...x,
          timelineTimes: UintRangeArray.From(x.timelineTimes).convert(BigIntify),
          tokenIds: UintRangeArray.From(x.tokenIds).convert(BigIntify),
          ownershipTimes: UintRangeArray.From(x.ownershipTimes).convert(BigIntify),
          transferTimes: UintRangeArray.From(x.transferTimes).convert(BigIntify),
          toList: new AddressList(x.toList),
          fromList: new AddressList(x.fromList),
          initiatedByList: new AddressList(x.initiatedByList),
          approvalIdList: new AddressList(x.approvalIdList),
          amountTrackerIdList: new AddressList(x.amountTrackerIdList),
          challengeTrackerIdList: new AddressList(x.challengeTrackerIdList)
        };
      }),
      this.collectionPermissions.canUpdateCollectionApprovals.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Checks if this permission is executable at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanAddMoreAliasPaths(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canAddMoreAliasPaths.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Checks if this permission is executable at a specific time (Date.now() by default).
   *
   * Wrapper for {@link ActionPermission.check}.
   */
  checkCanAddMoreCosmosCoinWrapperPaths(time?: NumberType) {
    return ActionPermission.check(
      this.collectionPermissions.canAddMoreCosmosCoinWrapperPaths.map((x) => x.convert(BigIntify)),
      time ? BigInt(time) : BigInt(Date.now())
    );
  }

  /**
   * Fetches and initializes a new BitBadgesCollection object from an API request. Must pass in a valid API instance.
   */
  static async FetchAndInitialize<T extends NumberType>(
    api: BaseBitBadgesApi<T>,
    options: { collectionId: CollectionId } & GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload
  ) {
    const collection = await BitBadgesCollection.GetCollections(api, { collectionsToFetch: [options] }).then((x) => x.collections[0]);
    if (!collection) throw new Error('No collection found');
    return new BitBadgesCollection(collection);
  }

  /**
   * Gets collections from the API. Must pass in a valid API instance.
   */
  static async GetCollections<T extends NumberType>(api: BaseBitBadgesApi<T>, body: iGetCollectionsPayload) {
    try {
      await assertValidModelPayload('iGetCollectionsPayload', body ?? {});

      const response = await api.axios.post<iGetCollectionsSuccessResponse<string>>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionsRoute()}`,
        body
      );
      return new GetCollectionsSuccessResponse(response.data).convert(api.ConvertFunction);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the balance for a specific address for a specific collection. Must pass in a valid API instance.
   */
  static async GetBalanceByAddress<T extends NumberType>(
    api: BaseBitBadgesApi<T>,
    collectionId: CollectionId,
    address: string,
    payload?: iGetBalanceByAddressPayload
  ): Promise<GetBalanceByAddressSuccessResponse<T>> {
    try {
      await assertValidModelPayload('iGetBalanceByAddressPayload', payload ?? {});

      api.assertPositiveCollectionId(collectionId);

      const response = await api.axios.get<iGetBalanceByAddressSuccessResponse<string>>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.GetBalanceByAddressRoute(collectionId, address)}`,
        { params: payload }
      );
      return new GetBalanceByAddressSuccessResponse(response.data).convert(api.ConvertFunction);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Fetches and initializes a batch of new BitBadgesCollection objects from an API request. Must pass in a valid API instance.
   */
  static async FetchAndInitializeBatch<T extends NumberType>(
    api: BaseBitBadgesApi<T>,
    collectionsToFetch: ({ collectionId: CollectionId } & GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload)[]
  ) {
    const collection = await BitBadgesCollection.GetCollections(api, { collectionsToFetch: collectionsToFetch });
    return collection.collections.map((x) => (x ? new BitBadgesCollection(x) : undefined));
  }

  /**
   * Fetches the owner information (balances) for a specific address for the current collection. This will update the current collection with the new response information.
   *
   * @remarks
   * Returns the cached value if already fetched. Use forceful to force a new fetch.
   */
  async fetchBalances(api: BaseBitBadgesApi<T>, address: NativeAddress, forceful?: boolean) {
    const currOwnerInfo = this.getBalanceInfo(address);
    if (currOwnerInfo && !forceful) return currOwnerInfo;

    const newOwnerInfo = await BitBadgesCollection.GetBalanceByAddress(api, this.collectionId, address);
    this.owners = this.owners.filter((x) => x.bitbadgesAddress !== newOwnerInfo.bitbadgesAddress);
    this.owners.push(newOwnerInfo);
    return newOwnerInfo;
  }

  private static isPrunedPayloadRedundant(
    pruned: GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload & { collectionId: CollectionId }
  ) {
    const prunedMetadata = pruned.metadataToFetch;
    const shouldFetchMetadata = Boolean((prunedMetadata?.uris && prunedMetadata.uris.length > 0) || !prunedMetadata?.doNotFetchCollectionMetadata);
    return !(
      shouldFetchMetadata ||
      (pruned.viewsToFetch && pruned.viewsToFetch.length > 0) ||
      pruned.fetchTotalBalances ||
      (pruned.challengeTrackersToFetch && pruned.challengeTrackersToFetch.length > 0) ||
      (pruned.approvalTrackersToFetch && pruned.approvalTrackersToFetch.length > 0) ||
      pruned.fetchPrivateParams ||
      pruned.tokenFloorPricesToFetch
    );
  }

  /**
   * Returns if a new collection API request body is redundant (meaning we already have the data cached).
   */
  isRedundantRequest(options: GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload) {
    return BitBadgesCollection.isPrunedPayloadRedundant(this.prunePayload(options));
  }

  /**
   * Prunes a new collection API request body to only request the data that is not already fetched.
   */
  prunePayload(options: GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload) {
    const prunedMetadataToFetch: MetadataFetchOptions = pruneMetadataToFetch(this, options.metadataToFetch);
    const prunedViewsToFetch = (options.viewsToFetch || []).filter((x) => this.viewHasMore(x.viewId));

    const challengeReq = options.challengeTrackersToFetch || [];
    let prunedChallengeTrackersToFetch: typeof challengeReq = [];
    if (challengeReq.length > 0 && this.challengeTrackers.length > 0) {
      const cachedChallengeKeys = new Set<string>();
      for (let i = 0; i < this.challengeTrackers.length; i++) {
        const y = this.challengeTrackers[i];
        cachedChallengeKeys.add(
          challengeTrackerKey(y.challengeTrackerId, y.approverAddress, y.collectionId, y.approvalLevel)
        );
      }
      prunedChallengeTrackersToFetch = challengeReq.filter(
        (x) => !cachedChallengeKeys.has(challengeTrackerKey(x.challengeTrackerId, x.approverAddress, x.collectionId, x.approvalLevel))
      );
    } else if (challengeReq.length > 0) {
      prunedChallengeTrackersToFetch = challengeReq.slice();
    }

    const approvalReq = options.approvalTrackersToFetch || [];
    let prunedApprovalTrackersToFetch: typeof approvalReq = [];
    if (approvalReq.length > 0 && this.approvalTrackers.length > 0) {
      const cachedApprovalKeys = new Set<string>();
      for (let i = 0; i < this.approvalTrackers.length; i++) {
        const y = this.approvalTrackers[i];
        cachedApprovalKeys.add(
          approvalTrackerKey(y.amountTrackerId, y.approverAddress, y.collectionId, y.approvedAddress, y.trackerType)
        );
      }
      prunedApprovalTrackersToFetch = approvalReq.filter(
        (x) => !cachedApprovalKeys.has(approvalTrackerKey(x.amountTrackerId, x.approverAddress, x.collectionId, x.approvedAddress, x.trackerType))
      );
    } else if (approvalReq.length > 0) {
      prunedApprovalTrackersToFetch = approvalReq.slice();
    }

    const shouldFetchTotal = !this.owners.find((x) => x.bitbadgesAddress === 'Total') && options.fetchTotalBalances;

    return {
      collectionId: this.collectionId,
      ...options,
      metadataToFetch: prunedMetadataToFetch,
      viewsToFetch: prunedViewsToFetch,
      challengeTrackersToFetch: prunedChallengeTrackersToFetch,
      approvalTrackersToFetch: prunedApprovalTrackersToFetch,
      fetchTotalBalances: shouldFetchTotal
    } as GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload & { collectionId: CollectionId };
  }

  /**
   * Specify a new fetch request for the current collection. This will update the current collection with the new response information.
   * For example, paginations, metadata, views, etc. will all be handled automatically.
   */
  async fetchAndUpdate(
    api: BaseBitBadgesApi<T>,
    options: GetMetadataForCollectionPayload & GetAdditionalCollectionDetailsPayload,
    forceful?: boolean
  ) {
    if (!forceful) {
      const pruned = this.prunePayload(options);
      if (BitBadgesCollection.isPrunedPayloadRedundant(pruned)) return;
      options = pruned;
    }

    const collection = await BitBadgesCollection.GetCollections(api, {
      collectionsToFetch: [{ collectionId: this.collectionId, ...options }]
    }).then((x) => x.collections[0]);
    if (!collection) throw new Error('No collection found');

    this.updateWithNewResponse(collection, forceful);
  }

  /**
   * Updates the current collection with a new response from the API. If forceful is true, we fully overwrite the current collection with the new response.
   * Else, we will append the new response to the current collection while handling duplicates, paginations, etc.
   */
  updateWithNewResponse(newResponse: BitBadgesCollection<T>, forceful?: boolean) {
    if (forceful) {
      const newCollectionInfo = new BitBadgesCollection(newResponse);
      Object.assign(this, newCollectionInfo);
      return;
    } else {
      const newCollectionInfo = updateCollectionWithResponse(this, newResponse);
      Object.assign(this, newCollectionInfo);
      return;
    }
  }

  /**
   * Wrapper for {@link fetchAndUpdate} that fetches collection metadata.
   */
  async fetchMetadata(api: BaseBitBadgesApi<T>, options: GetMetadataForCollectionPayload, forceful?: boolean) {
    if (!forceful) {
      if (options.metadataToFetch) options.metadataToFetch = this.pruneMetadataToFetch(options.metadataToFetch);
    }

    await this.fetchAndUpdate(api, options, forceful);
  }

  /**
   * Returns if the view has more pages to fetch.
   */
  viewHasMore(viewId: string) {
    return this.views[viewId]?.pagination?.hasMore ?? true;
  }

  /**
   * Returns the pagination information for a specific view ({ hasMore, bookmark }).
   */
  getViewPagination(viewId: string) {
    return this.views[viewId]?.pagination;
  }

  /**
   * Returns the bookmark for a specific view. This is used to fetch the next page.
   */
  getViewBookmark(viewId: string) {
    return this.views[viewId]?.pagination?.bookmark;
  }

  /**
   * Fetches the next page for a specific view. This will update the current collection with the new response information (handling paginations).
   *
   * If the view has no more pages, this will do nothing.
   */
  async fetchNextForView(api: BaseBitBadgesApi<T>, viewType: CollectionViewKey, viewId: string, oldestFirst?: boolean, address?: string) {
    if (!this.viewHasMore(viewId)) return;

    await this.fetchAndUpdate(api, {
      viewsToFetch: [
        {
          viewType: viewType,
          viewId: viewId,
          bookmark: this.views[viewId]?.pagination?.bookmark || '',
          oldestFirst: oldestFirst,
          address: address
        }
      ]
    });
  }

  /**
   * Fetches the entire view (all pages) for a specific view. This will update the current collection with the new response information.
   *
   * There is a 1 second delay between each page fetch to prevent rate limiting.
   */
  async fetchAllForView(api: BaseBitBadgesApi<T>, viewType: CollectionViewKey, viewId: string, oldestFirst?: boolean, address?: string) {
    while (this.viewHasMore(viewId)) {
      await this.fetchNextForView(api, viewType, viewId, oldestFirst, address);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  /**
   * Type agnostic get view function. Uses the viewType to determine the type of view to fetch.
   */
  getView<KeyType extends CollectionViewKey>(viewType: KeyType, viewId: string): CollectionViewData<T>[KeyType] {
    switch (viewType) {
      case 'transferActivity':
        return this.getActivityView(viewId) as CollectionViewData<T>[KeyType];
      case 'owners':
        return this.getOwnersView(viewId) as CollectionViewData<T>[KeyType];
      case 'amountTrackers':
        return this.getApprovalTrackersView(viewId) as CollectionViewData<T>[KeyType];
      case 'challengeTrackers':
        return this.getChallengeTrackersView(viewId) as CollectionViewData<T>[KeyType];
      case 'listings':
        return this.getListingsView(viewId) as CollectionViewData<T>[KeyType];
      case 'tokenFloorPrices':
        return this.getTokenFloorPricesView(viewId) as CollectionViewData<T>[KeyType];
      default:
        throw new Error(`Unknown view type: ${viewType}`);
    }
  }

  /**
   * Gets the documents for a specific view.
   */
  getActivityView(viewId: string) {
    return resolveViewDocs(this.views[viewId]?.ids, this.activity) as TransferActivityDoc<T>[];
  }

  /**
   * Gets the documents for a specific view.
   */
  getOwnersView(viewId: string) {
    return resolveViewDocs(this.views[viewId]?.ids, this.owners) as BalanceDocWithDetails<T>[];
  }

  /**
   * Gets the documents for a specific view.
   */
  getChallengeTrackersView(viewId: string) {
    return resolveViewDocs(this.views[viewId]?.ids, this.challengeTrackers) as MerkleChallengeTrackerDoc<T>[];
  }

  /**
   * Gets the documents for a specific view.
   */
  getListingsView(viewId: string) {
    return resolveViewDocs(this.views[viewId]?.ids, this.listings) as UtilityPageDoc<T>[];
  }

  /**
   * Gets the documents for a specific view. */
  getApprovalTrackersView(viewId: string) {
    return resolveViewDocs(this.views[viewId]?.ids, this.approvalTrackers) as ApprovalTrackerDoc<T>[];
  }

  /**
   * Gets the documents for a specific view.
   */
  getTokenFloorPricesView(viewId: string) {
    return resolveViewDocs(this.views[viewId]?.ids, this.tokenFloorPrices) as TokenFloorPriceDoc<T>[];
  }

  /**
   * Generates the alias for a specific token ID. Collection alias is stored in the root of the collection.
   *
   * Wrapper for {@link generateAlias}.
   */
  generateAliasForTokenId(tokenId: T) {
    const moduleName = 'tokenization';
    const derivationKeys = getAliasDerivationKeysForBadge(this.collectionId, tokenId);
    return generateAlias(moduleName, derivationKeys);
  }

  /**
   * Returns all the unhandled collection approvals. Unhandled means disapproved.
   *
   * Wrapper for {@link getUnhandledCollectionApprovals}.
   */
  getUnhandledCollectionApprovals() {
    return getUnhandledCollectionApprovals(
      this.collectionApprovals.map((x) => x.convert(BigIntify)),
      true
    );
  }

  /**
   * Returns all the non-mint collection approvals.
   *
   * Wrapper for {@link getNonMintApprovals}.
   */
  getNonMintCollectionApprovals() {
    return getNonMintApprovals(this.collectionApprovals.map((x) => x.convert(BigIntify)));
  }

  /**
   * Returns all the mint collection approvals.
   *
   * Wrapper for {@link getMintApprovals}.
   */
  getMintCollectionApprovals() {
    return getMintApprovals(this.collectionApprovals.map((x) => x.convert(BigIntify)));
  }

  /**
   * Returns the status of this collection in the refresh queue.
   */
  static async GetRefreshStatus<T extends NumberType>(api: BaseBitBadgesApi<T>, collectionId: string) {
    try {
      api.assertPositiveCollectionId(collectionId);

      const response = await api.axios.get<iRefreshStatusSuccessResponse<string>>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.GetRefreshStatusRoute(collectionId)}`
      );
      return new RefreshStatusSuccessResponse(response.data).convert(api.ConvertFunction);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Check the refresh queue status for the collection via the API.
   */
  async getRefreshStatus(api: BaseBitBadgesApi<T>) {
    return await BitBadgesCollection.GetRefreshStatus(api, this.collectionId);
  }

  /**
   * Trigger a refresh for the collection via the API. Note there is a cooldown period for refreshing.
   */
  static async RefreshMetadata<T extends NumberType>(api: BaseBitBadgesApi<T>, collectionId: string, body?: iRefreshMetadataPayload) {
    try {
      await assertValidModelPayload('iRefreshMetadataPayload', body ?? {});

      api.assertPositiveCollectionId(collectionId);

      const response = await api.axios.post<iRefreshMetadataSuccessResponse>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.RefreshMetadataRoute(collectionId)}`,
        body
      );
      return new RefreshMetadataSuccessResponse(response.data);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Trigger a refresh for the collection via the API. Note there is a cooldown period for refreshing.
   */
  async refresh(api: BaseBitBadgesApi<T>) {
    return await BitBadgesCollection.RefreshMetadata(api, this.collectionId);
  }

  /**
   * Gets activity for a specific token ID. You have to handle the pagination yourself.
   */
  static async GetTokenActivity<T extends NumberType>(
    api: BaseBitBadgesApi<T>,
    collectionId: CollectionId,
    tokenId: NumberType,
    payload?: iGetTokenActivityPayload
  ) {
    try {
      await assertValidModelPayload('iGetTokenActivityPayload', payload ?? {});

      api.assertPositiveCollectionId(collectionId);
      api.assertPositiveInteger(tokenId);

      const response = await api.axios.get<iGetTokenActivitySuccessResponse<string>>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.GetTokenActivityRoute(collectionId, tokenId)}`,
        { params: payload }
      );
      return new GetTokenActivitySuccessResponse(response.data).convert(api.ConvertFunction);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get the token activity for a specific token ID. You have to handle the pagination yourself.
   */
  async getTokenActivity(api: BaseBitBadgesApi<T>, tokenId: T, body: iGetTokenActivityPayload) {
    return await BitBadgesCollection.GetTokenActivity(api, this.collectionId, tokenId, body);
  }

  /**
   * Gets owners for a specific token ID. You have to handle the pagination yourself.
   */
  static async GetOwners<T extends NumberType>(
    api: BaseBitBadgesApi<T>,
    collectionId: CollectionId,
    tokenId: NumberType,
    payload?: iGetOwnersPayload
  ) {
    try {
      await assertValidModelPayload('iGetOwnersPayload', payload ?? {});

      api.assertPositiveCollectionId(collectionId);
      api.assertPositiveInteger(tokenId);

      const response = await api.axios.get<iGetOwnersSuccessResponse<string>>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.GetOwnersRoute(collectionId, tokenId)}`,
        { params: payload }
      );
      return new GetOwnersSuccessResponse(response.data).convert(api.ConvertFunction);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the owners for a specific token. You have to handle the pagination yourself.
   */
  async getOwners(api: BaseBitBadgesApi<T>, tokenId: T, body: iGetOwnersPayload) {
    return await BitBadgesCollection.GetOwners(api, this.collectionId, tokenId, body);
  }

  /**
   * Execute a filter query for the collection. You have to handle the pagination yourself.
   */
  static async FilterTokensInCollection<T extends NumberType>(
    api: BaseBitBadgesApi<T>,
    collectionId: string,
    body: iFilterTokensInCollectionPayload
  ) {
    try {
      await assertValidModelPayload('iFilterTokensInCollectionPayload', body ?? {});

      const response = await api.axios.post<iFilterTokensInCollectionSuccessResponse<string>>(
        `${api.BACKEND_URL}${BitBadgesApiRoutes.FilterTokensInCollectionRoute(collectionId)}`,
        body
      );
      return new FilterTokensInCollectionSuccessResponse(response.data).convert(api.ConvertFunction);
    } catch (error) {
      await api.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Execute a filter query for the collection. You have to handle the pagination yourself.
   */
  async FilterTokensInCollection(api: BaseBitBadgesApi<T>, bodyOptions: Omit<iFilterTokensInCollectionPayload, 'collectionId'>) {
    return await BitBadgesCollection.FilterTokensInCollection(api, this.collectionId, bodyOptions);
  }
}

type CollectionViewData<T extends NumberType> = {
  transferActivity: TransferActivityDoc<T>[];
  owners: BalanceDocWithDetails<T>[];
  amountTrackers: ApprovalTrackerDoc<T>[];
  challengeTrackers: MerkleChallengeTrackerDoc<T>[];
  listings: UtilityPageDoc<T>[];
  tokenFloorPrices: TokenFloorPriceDoc<T>[];
};

/**
  @category Indexer
*/
export interface CollectionMap<T extends NumberType> {
  [collectionId: string]: BitBadgesCollection<T> | undefined;
}

/**
 * @category Indexer
 */
export function convertCollectionMap<T extends NumberType, U extends NumberType>(
  item: CollectionMap<T>,
  convertFunction: (item: NumberType) => U
): CollectionMap<U> {
  return Object.fromEntries(
    Object.entries(item).map(([key, value]) => {
      return [key, value ? value.convert(convertFunction) : undefined];
    })
  );
}

function encodeTrackerKeyPart(v: unknown): string {
  if (v === undefined) return 'u';
  if (v === null) return 'n';
  if (typeof v === 'string') return `s${v.length}:${v}`;
  return `${typeof v}:${String(v)}`;
}

function challengeTrackerKey(
  challengeTrackerId: unknown,
  approverAddress: unknown,
  collectionId: unknown,
  approvalLevel: unknown
): string {
  return `${encodeTrackerKeyPart(challengeTrackerId)}|${encodeTrackerKeyPart(approverAddress)}|${encodeTrackerKeyPart(collectionId)}|${encodeTrackerKeyPart(approvalLevel)}`;
}

function approvalTrackerKey(
  amountTrackerId: unknown,
  approverAddress: unknown,
  collectionId: unknown,
  approvedAddress: unknown,
  trackerType: unknown
): string {
  return `${encodeTrackerKeyPart(amountTrackerId)}|${encodeTrackerKeyPart(approverAddress)}|${encodeTrackerKeyPart(collectionId)}|${encodeTrackerKeyPart(approvedAddress)}|${encodeTrackerKeyPart(trackerType)}`;
}

function normalizeRangesToBigInt(ranges: readonly iUintRange<NumberType>[]): BigIntInterval[] {
  const len = ranges.length;
  if (len === 0) return [];
  const raw: BigIntInterval[] = [];
  let sorted = true;
  let prevStart = 0n;
  for (let i = 0; i < len; i++) {
    const r = ranges[i];
    if (r === null || r === undefined || typeof r !== 'object') continue;
    const s = BigInt(r.start);
    const e = BigInt(r.end);
    if (s > e) continue;
    if (raw.length > 0 && s < prevStart) sorted = false;
    prevStart = s;
    raw.push({ start: s, end: e });
  }
  if (raw.length <= 1) return raw;
  if (!sorted) {
    raw.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  }
  const merged: BigIntInterval[] = [];
  let curStart = raw[0].start;
  let curEnd = raw[0].end;
  for (let i = 1; i < raw.length; i++) {
    const r = raw[i];
    if (r.start <= curEnd + 1n) {
      if (r.end > curEnd) curEnd = r.end;
    } else {
      merged.push({ start: curStart, end: curEnd });
      curStart = r.start;
      curEnd = r.end;
    }
  }
  merged.push({ start: curStart, end: curEnd });
  return merged;
}

/**
 * Prunes the metadata to fetch based on the cached collection and the metadata fetch request
 */
const pruneMetadataToFetch = <T extends NumberType>(cachedCollection: BitBadgesCollection<T>, metadataFetchReq?: MetadataFetchOptions) => {
  if (!cachedCollection) throw new Error('Collection does not exist');

  const metadataToFetch: Required<MetadataFetchOptions> = {
    doNotFetchCollectionMetadata: cachedCollection.getCollectionMetadata() !== undefined || metadataFetchReq?.doNotFetchCollectionMetadata || false,
    uris: [],
    tokenIds: []
  };

  if (!metadataFetchReq) {
    return {
      ...metadataToFetch,
      uris: metadataToFetch.uris ?? []
    } as { doNotFetchCollectionMetadata: boolean; uris: string[] };
  }

  const tokenMetadata = cachedCollection.getTokenMetadata();

  //See if we already have the metadata corresponding to the uris
  if (metadataFetchReq.uris && metadataFetchReq.uris.length > 0) {
    const fetchedUris = new Set<string>();
    for (let i = 0; i < tokenMetadata.length; i++) {
      const details = tokenMetadata[i];
      if (details.fetchedUri && details.metadata !== undefined) {
        fetchedUris.add(details.fetchedUri);
      }
    }
    for (const uri of metadataFetchReq.uris) {
      if (uri && !fetchedUris.has(uri)) {
        metadataToFetch.uris.push(uri);
      }
    }
  }

  //Check if we have all metadata corresponding to the tokenIds
  if (metadataFetchReq.tokenIds && metadataFetchReq.tokenIds.length > 0) {
    const segments = buildFirstMatchIntervalIndex(tokenMetadata, (d) => d.tokenIds);

    // Precompute sorted merged covered intervals in O(S)
    const covered: BigIntInterval[] = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (covered.length > 0 && seg.start <= covered[covered.length - 1].end + 1n) {
        if (seg.end > covered[covered.length - 1].end) {
          covered[covered.length - 1].end = seg.end;
        }
      } else {
        covered.push({ start: seg.start, end: seg.end });
      }
    }

    const normalizedTokenIdsCache = new Map<number, BigIntInterval[]>();
    const getNormalizedRanges = (detailsIdx: number): BigIntInterval[] => {
      let cached = normalizedTokenIdsCache.get(detailsIdx);
      if (!cached) {
        cached = normalizeRangesToBigInt(tokenMetadata[detailsIdx].tokenIds);
        normalizedTokenIdsCache.set(detailsIdx, cached);
      }
      return cached;
    };

    const pushCoalesced = (out: BigIntInterval[], start: bigint, end: bigint) => {
      if (out.length > 0 && start <= out[out.length - 1].end + 1n) {
        if (end > out[out.length - 1].end) {
          out[out.length - 1].end = end;
        }
      } else {
        out.push({ start, end });
      }
    };

    for (const tokenId of metadataFetchReq.tokenIds) {
      const tokenIdCastedAsNumber = tokenId as NumberType;

      let qStart: bigint;
      let qEnd: bigint;
      if (
        typeof tokenIdCastedAsNumber === 'object' &&
        tokenId !== null &&
        (tokenId as iUintRange<NumberType>).start &&
        (tokenId as iUintRange<NumberType>).end
      ) {
        const rangeObj = tokenId as iUintRange<NumberType>;
        qStart = BigInt(rangeObj.start);
        qEnd = BigInt(rangeObj.end);
      } else {
        const val = BigInt(tokenIdCastedAsNumber);
        qStart = val;
        qEnd = val;
      }

      // Compute [qStart, qEnd] \ ([1n, GO_MAX_UINT_64] \ covered) in O(log C + matches)
      // Equivalent to ([qStart, qEnd] \ [1n, GO_MAX_UINT_64]) U ([qStart, qEnd] ∩ [1n, GO_MAX_UINT_64] ∩ covered)
      let tokenIdsLeft: BigIntInterval[] = [];
      if (qStart <= qEnd) {
        if (qStart < 1n) {
          pushCoalesced(tokenIdsLeft, qStart, qEnd < 0n ? qEnd : 0n);
        }

        const inStart = qStart > 1n ? qStart : 1n;
        const inEnd = qEnd < GO_MAX_UINT_64 ? qEnd : GO_MAX_UINT_64;
        if (inStart <= inEnd && covered.length > 0) {
          // Binary search for first covered interval with end >= inStart
          let lo = 0;
          let hi = covered.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (covered[mid].end < inStart) {
              lo = mid + 1;
            } else {
              hi = mid;
            }
          }
          for (let j = lo; j < covered.length; j++) {
            const c = covered[j];
            if (c.start > inEnd) break;
            const ovStart = c.start > inStart ? c.start : inStart;
            const ovEnd = c.end < inEnd ? c.end : inEnd;
            pushCoalesced(tokenIdsLeft, ovStart, ovEnd);
          }
        }

        if (qEnd > GO_MAX_UINT_64) {
          pushCoalesced(tokenIdsLeft, qStart > GO_MAX_UINT_64 ? qStart : GO_MAX_UINT_64 + 1n, qEnd);
        }
      }

      let head = 0;
      let infiniteLoopPreventer = 0;
      //Intutition: check singular, starting token ID. If it is same as others, handle all together. Else, just handle that and continue
      while (head < tokenIdsLeft.length) {
        const currBadgeUintRange = tokenIdsLeft[head];
        if (infiniteLoopPreventer++ > 1000) throw new Error('Infinite loop detected'); //Should never happen

        const seg = findFirstMatchSegment(segments, currBadgeUintRange.start);
        if (!seg) {
          throw new Error('Token ID not found in metadata'); //Shouldn't reach here since we handled above
        }

        const metadataDetails = seg.item;
        if (metadataDetails.metadata == undefined) {
          //We do not have metadata for this tokenId yet
          //If it has a placeholder, the URI only applies to this tokenId. Else, we can apply it to all tokenIds that map to this metadataId
          if (metadataDetails.uri.includes('{id}')) {
            metadataToFetch.uris.push(metadataDetails.uri.replace('{id}', currBadgeUintRange.start.toString()));
            if (currBadgeUintRange.start === currBadgeUintRange.end) {
              head++;
            } else {
              currBadgeUintRange.start = currBadgeUintRange.start + 1n;
            }
          } else {
            metadataToFetch.uris.push(metadataDetails.uri);
            tokenIdsLeft = subtractSortedBigIntIntervals(tokenIdsLeft, head, getNormalizedRanges(seg.itemIdx));
            head = 0;
          }
        } else {
          //We have metadata already and the fetchedUri applys to all these tokenIds so we can remove them all at once
          tokenIdsLeft = subtractSortedBigIntIntervals(tokenIdsLeft, head, getNormalizedRanges(seg.itemIdx));
          head = 0;
        }
      }
    }
  }

  return {
    ...metadataToFetch,
    uris: metadataToFetch.uris ?? []
  } as { doNotFetchCollectionMetadata: boolean; uris: string[] };
};

function mergeByDocId<D extends { _docId: string }>(existing: D[], incoming: D[] | undefined): D[] {
  if (!incoming || incoming.length === 0) return existing;
  const indexById = new Map<string, number>();
  for (let i = 0; i < existing.length; i++) {
    if (!indexById.has(existing[i]._docId)) {
      indexById.set(existing[i]._docId, i);
    }
  }
  for (const item of incoming) {
    const existingIdx = indexById.get(item._docId);
    if (existingIdx !== undefined) {
      existing[existingIdx] = item;
    } else {
      indexById.set(item._docId, existing.length);
      existing.push(item);
    }
  }
  return existing;
}

function updateCollectionWithResponse<T extends NumberType>(
  oldCollection: BitBadgesCollection<T> | undefined,
  newCollectionResponse: BitBadgesCollection<T>
): BitBadgesCollection<T> {
  //TODO: No idea why the deep copy is necessary but it breaks the timeline batch updates for existing collections if not
  //      One place to look: somehow, I think that the indivudal elements in .tokenIds are the same object (cached[0].tokenIds === new[0].tokenIds)
  //      I think the cachedCollection deepCopyPrimitives is the important one, but I'm not sure

  const convertFunction = getConverterFunction(newCollectionResponse.createdBlock);
  let cachedCollection = oldCollection ? oldCollection.convert(convertFunction) : undefined;
  if (!cachedCollection) return newCollectionResponse;

  const newCollection = newCollectionResponse;

  const newTokenMetadata =
    newCollection.getTokenMetadata() && newCollection.getTokenMetadata().length > 0
      ? TokenMetadataDetails.batchUpdateTokenMetadata(
          cachedCollection.getTokenMetadata(),
          newCollection
            .getTokenMetadata()
            .map((x) => x.convert(convertFunction))
            .filter((x) => x.metadata) //only update if we have new metadata
        )
      : cachedCollection.getTokenMetadata();

  const newViews = cachedCollection?.views || {};

  if (newCollection.views) {
    for (const [key, val] of Object.entries(newCollection.views)) {
      if (!val) continue;
      const oldVal = cachedCollection?.views[key];
      const newVal = val;

      newViews[key] = {
        ids: Array.from(new Set([...(oldVal?.ids || []), ...(newVal?.ids || [])])),
        pagination: newVal.pagination,
        type: val.type
      };
    }
  }

  const activity = mergeByDocId(cachedCollection.activity || [], newCollection.activity);
  const owners = mergeByDocId(cachedCollection.owners || [], newCollection.owners);
  const challengeTrackers = mergeByDocId(cachedCollection.challengeTrackers || [], newCollection.challengeTrackers);
  const approvalTrackers = mergeByDocId(cachedCollection.approvalTrackers || [], newCollection.approvalTrackers);
  const listings = mergeByDocId(cachedCollection.listings || [], newCollection.listings);
  const tokenFloorPrices = mergeByDocId(cachedCollection.tokenFloorPrices || [], newCollection.tokenFloorPrices);

  const newCollectionMetadata = newCollection.getCollectionMetadata() || cachedCollection?.getCollectionMetadata();
  const newCollectionMetadataToSet = newCollection.collectionMetadata || cachedCollection?.collectionMetadata;
  newCollectionMetadataToSet.metadata = newCollectionMetadata;

  //Update details accordingly. Note that there are certain fields which are always returned like collectionId, collectionUri, tokenUris, etc. We just ...spread these from the new response.
  cachedCollection = new BitBadgesCollection({
    ...cachedCollection,
    ...newCollection,
    collectionMetadata: newCollectionMetadataToSet,
    tokenMetadata: newTokenMetadata,
    activity,
    owners,
    challengeTrackers,
    approvalTrackers,
    listings,
    views: newViews,
    tokenFloorPrices
  });

  if (cachedCollection.collectionId === NEW_COLLECTION_ID) {
    if (cachedCollection.collectionMetadata?.metadata) {
      delete cachedCollection.collectionMetadata.metadata.fetchedAt;
      delete cachedCollection.collectionMetadata.metadata.fetchedAtBlock;
    }

    if (cachedCollection.tokenMetadata) {
      for (const metadata of cachedCollection.tokenMetadata) {
        if (metadata.metadata) {
          delete metadata.metadata.fetchedAt;
          delete metadata.metadata.fetchedAtBlock;
        }
      }
    }
  }

  return cachedCollection;
}

/**
 * @category API Requests / Responses
 */
export interface iGetCollectionsSuccessResponse<T extends NumberType> {
  collections: (iBitBadgesCollection<T> | undefined)[];
}

export class GetCollectionsSuccessResponse<T extends NumberType>
  extends BaseNumberTypeClass<GetCollectionsSuccessResponse<T>>
  implements iGetCollectionsSuccessResponse<T>
{
  collections: (BitBadgesCollection<T> | undefined)[];

  constructor(data: iGetCollectionsSuccessResponse<T>) {
    super();
    this.collections = data.collections.map((collection) => (collection ? new BitBadgesCollection(collection) : undefined));
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): GetCollectionsSuccessResponse<U> {
    const res = Object.create(GetCollectionsSuccessResponse.prototype) as GetCollectionsSuccessResponse<U>;
    res.collections = this.collections.map((collection) => (collection ? collection.convert(convertFunction, options) : undefined));
    return res;
  }
}
