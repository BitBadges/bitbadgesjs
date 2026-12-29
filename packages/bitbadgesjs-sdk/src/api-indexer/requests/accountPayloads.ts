import type { NumberType } from '@/common/string-numbers.js';
import type { iBatchTokenDetails } from '@/core/batch-utils.js';
import type { NativeAddress } from '../docs-types/interfaces.js';

/**
 * The supported view keys for fetching account details.
 *
 * @category API Requests / Responses
 */
export type AccountViewKey =
  | 'siwbbRequests'
  | 'transferActivity'
  | 'tokensCollected'
  | 'createdTokens'
  | 'managingTokens'
  | 'publicClaimActivity'
  | 'allClaimActivity'
  | 'pointsActivity';

/**
 * This defines the options for fetching additional account details.
 *
 * A view is a way of fetching additional details about an account, and these will be queryable in the response via the `views` property.
 *
 * Each view has a bookmark that is used for pagination and must be supplied to get the next page.
 *
 * @typedef {Object} AccountFetchDetails
 *
 * @property {string} [address] - If present, the account corresponding to the specified address will be fetched. Please only specify one of `address` or `username`.
 * @property {string} [username] - If present, the account corresponding to the specified username will be fetched. Please only specify one of `address` or `username`.
 * @property {boolean} [fetchSequence] - If true, the sequence will be fetched from the blockchain.
 * @property {boolean} [fetchBalance] - If true, the $BADGE balance will be fetched from the blockchain.
 * @property {boolean} [noExternalCalls] - If true, only fetches local information stored in DB. Nothing external like resolved names, avatars, etc.
 * @property {Array<{ viewType: string, bookmark: string }>} [viewsToFetch] - An array of views to fetch with associated bookmarks.
 *
 * @category API Requests / Responses
 */
export type AccountFetchDetails = {
  /** The address of the user. This can be their native address. Only one of address or username should be specified. */
  address?: NativeAddress;
  /** The username of the user. Only one of address or username should be specified. */
  username?: string;
  /**
   * If true, we will only fetch a partial set of the document for the user.
   *
   * Currently includes: username, profile pic, and latest signed in chain
   *
   * Pretty much, anything you need to display the address but not the full profile
   */
  partialProfile?: boolean;

  /** An array of views to fetch */
  viewsToFetch?: {
    /** Unique view ID. Used for pagination. All fetches w/ same ID should be made with same criteria. */
    viewId: string;
    /** The base view type to fetch. */
    viewType: AccountViewKey;
    /** If defined, we will filter the view to only include the specified collections. */
    specificCollections?: iBatchTokenDetails<NumberType>[];
    /** Oldest first. By default, we fetch newest */
    oldestFirst?: boolean;
    /** A bookmark to pass in for pagination. "" for first request. */
    bookmark: string;
    /** The standard to filter by for the view. */
    standard?: string;
  }[];
};

/**
 * @category API Requests / Responses
 */
export interface iGetAccountPayload {
  address?: NativeAddress;
  username?: string;
}

/**
 * @category API Requests / Responses
 */
export interface iGetAccountsPayload {
  accountsToFetch: AccountFetchDetails[];
}
