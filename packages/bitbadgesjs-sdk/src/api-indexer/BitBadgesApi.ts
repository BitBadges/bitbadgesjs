import type { NumberType } from '@/common/string-numbers.js';
import { syncProtocolVersionFromStatus } from '@/core/protocolVersion.js';
import { BitBadgesCollection, GetCollectionsSuccessResponse, iGetCollectionsPayload } from './BitBadgesCollection.js';

import type { CollectionId, iAmountTrackerIdDetails } from '@/interfaces/index.js';
import type { BalanceDocWithDetails } from './docs-types/docs.js';
import type { iEstimateSwapPayload, iEstimateSwapSuccessResponse } from '@/gamm/indexer.js';
import { assertApiString, assertValidApiPayload } from './validateApiPayload.js';
import { assertValidModelPayload } from './validateModelPayload.js';
import type { GetAccountSuccessResponse, GetAccountsSuccessResponse, iGetAccountPayload, iGetAccountsPayload } from './BitBadgesUserInfo.js';
import { BitBadgesUserInfo } from './BitBadgesUserInfo.js';
import type { iBitBadgesApi } from './base.js';
import { BaseBitBadgesApi } from './base.js';
import type { DynamicDataHandlerType, NativeAddress, iChallengeTrackerIdDetails } from './docs-types/interfaces.js';
import {
  FilterSuggestionsSuccessResponse,
  FilterTokensInCollectionSuccessResponse,
  GetBalanceByAddressSpecificTokenSuccessResponse,
  GetBalanceByAddressSuccessResponse,
  GetOwnersSuccessResponse,
  GetTokenActivitySuccessResponse,
  RefreshMetadataSuccessResponse,
  RefreshStatusSuccessResponse,
  iFilterSuggestionsPayload,
  iFilterSuggestionsSuccessResponse,
  iFilterTokensInCollectionPayload,
  iGetBalanceByAddressPayload,
  iGetBalanceByAddressSpecificTokenSuccessResponse,
  iGetBalanceByAddressSuccessResponse,
  iGetOwnersPayload,
  iGetTokenActivityPayload,
  iRefreshMetadataPayload
} from './requests/collections.js';
import {
  AddApprovalDetailsToOffChainStorageSuccessResponse,
  AddToIpfsSuccessResponse,
  BatchStoreActionSuccessResponse,
  BroadcastTxSuccessResponse,
  CheckClaimSuccessSuccessResponse,
  CheckSignInStatusSuccessResponse,
  CompleteClaimSuccessResponse,
  CreateApiKeySuccessResponse,
  CreateClaimSuccessResponse,
  CreateDeveloperAppSuccessResponse,
  CreateDynamicDataStoreSuccessResponse,
  CreatePluginSuccessResponse,
  CreateSIWBBRequestSuccessResponse,
  CreateUtilityPageSuccessResponse,
  DeleteApiKeySuccessResponse,
  DeleteClaimSuccessResponse,
  DeleteDeveloperAppSuccessResponse,
  DeleteDynamicDataStoreSuccessResponse,
  DeletePluginSuccessResponse,
  DeleteSIWBBRequestSuccessResponse,
  DeleteUtilityPageSuccessResponse,
  ExchangeSIWBBAuthorizationCodeSuccessResponse,
  FetchMetadataDirectlySuccessResponse,
  GenericBlockinVerifySuccessResponse,
  GenericVerifyAssetsSuccessResponse,
  GetActiveAuthorizationsSuccessResponse,
  GetApiKeysSuccessResponse,
  GetBrowseSuccessResponse,
  GetClaimAttemptStatusSuccessResponse,
  GetClaimAttemptsSuccessResponse,
  GetClaimSuccessResponse,
  GetClaimsSuccessResponse,
  GetCollectionAmountTrackerByIdSuccessResponse,
  GetCollectionChallengeTrackerByIdSuccessResponse,
  GetDeveloperAppSuccessResponse,
  GetDeveloperAppsSuccessResponse,
  GetDynamicDataActivitySuccessResponse,
  GetDynamicDataStoreSuccessResponse,
  GetDynamicDataStoreValueSuccessResponse,
  GetDynamicDataStoreValuesPaginatedSuccessResponse,
  GetDynamicDataStoresSuccessResponse,
  GetGatedContentForClaimSuccessResponse,
  GetOnChainDynamicStoreSuccessResponse,
  GetOnChainDynamicStoreValueSuccessResponse,
  GetOnChainDynamicStoreValuesPaginatedSuccessResponse,
  GetOnChainDynamicStoresByCreatorSuccessResponse,
  GetPluginErrorsSuccessResponse,
  GetPluginSuccessResponse,
  GetPluginsSuccessResponse,
  GetReservedClaimCodesSuccessResponse,
  GetSIWBBRequestsForDeveloperAppSuccessResponse,
  GetSearchSuccessResponse,
  GetSignInChallengeSuccessResponse,
  GetStatusSuccessResponse,
  GetSwapActivitiesSuccessResponse,
  GetSwapAssetsSuccessResponse,
  GetSwapBalancesSuccessResponse,
  GetSwapChainsSuccessResponse,
  GetSwapStatusSuccessResponse,
  GetSkipAssetsSuccessResponse,
  GetSkipBalancesSuccessResponse,
  GetSkipChainsSuccessResponse,
  GetSkipTxStatusSuccessResponse,
  GetIntentsSuccessResponse,
  FilterCollectionApprovalsSuccessResponse,
  TrackSwapSuccessResponse,
  TrackSkipTxSuccessResponse,
  GetTokensFromFaucetSuccessResponse,
  GetUtilityPageSuccessResponse,
  GetUtilityPagesSuccessResponse,
  OauthRevokeSuccessResponse,
  PerformStoreActionSuccessResponse,
  RotateApiKeySuccessResponse,
  RotateSIWBBRequestSuccessResponse,
  ScheduleTokenRefreshSuccessResponse,
  SearchClaimsSuccessResponse,
  SearchDeveloperAppsSuccessResponse,
  SearchDynamicDataStoresSuccessResponse,
  SearchPluginsSuccessResponse,
  SearchUtilityPagesSuccessResponse,
  SignOutSuccessResponse,
  SimulateClaimSuccessResponse,
  SimulateTxSuccessResponse,
  UpdateAccountInfoSuccessResponse,
  UpdateClaimSuccessResponse,
  UpdateDeveloperAppSuccessResponse,
  UpdateDynamicDataStoreSuccessResponse,
  UpdatePluginSuccessResponse,
  UpdateUtilityPageSuccessResponse,
  VerifySignInSuccessResponse,
  iAddApprovalDetailsToOffChainStoragePayload,
  iAddApprovalDetailsToOffChainStorageSuccessResponse,
  iAddToIpfsPayload,
  iAddToIpfsSuccessResponse,
  iBroadcastTxPayload,
  iBroadcastTxSuccessResponse,
  iCheckSignInStatusPayload,
  iCheckSignInStatusSuccessResponse,
  iCompleteClaimPayload,
  iCompleteClaimSuccessResponse,
  iCreateApiKeyPayload,
  iCreateClaimPayload,
  iCreateDeveloperAppPayload,
  iCreateDynamicDataStorePayload,
  iCreateDynamicDataStoreSuccessResponse,
  iCreatePluginPayload,
  iCreateSIWBBRequestPayload,
  iCreateSIWBBRequestSuccessResponse,
  iCreateUtilityPagePayload,
  iDeleteApiKeyPayload,
  iDeleteClaimPayload,
  iDeleteDeveloperAppPayload,
  iDeleteDynamicDataStorePayload,
  iDeletePluginPayload,
  iDeleteSIWBBRequestPayload,
  iDeleteSIWBBRequestSuccessResponse,
  iDeleteUtilityPagePayload,
  iExchangeSIWBBAuthorizationCodePayload,
  iExchangeSIWBBAuthorizationCodeSuccessResponse,
  iFetchMetadataDirectlyPayload,
  iFetchMetadataDirectlySuccessResponse,
  iGenericBlockinVerifyPayload,
  iGenericBlockinVerifySuccessResponse,
  iGenericVerifyAssetsPayload,
  iGenericVerifyAssetsSuccessResponse,
  iGetActiveAuthorizationsPayload,
  iGetApiKeysPayload,
  iGetBrowsePayload,
  iGetBrowseSuccessResponse,
  iGetClaimAttemptStatusSuccessResponse,
  iGetClaimAttemptsPayload,
  iGetClaimPayload,
  iGetClaimsPayloadV1,
  iGetClaimsSuccessResponse,
  iGetCollectionAmountTrackerByIdSuccessResponse,
  iGetCollectionChallengeTrackerByIdSuccessResponse,
  iGetCreatorPluginsPayload,
  iGetDeveloperAppPayload,
  iGetDeveloperAppsPayload,
  iGetDynamicDataActivityPayload,
  iGetDynamicDataStorePayload,
  iGetDynamicDataStoreValuePayload,
  iGetDynamicDataStoreValuesPaginatedPayload,
  iGetDynamicDataStoresPayload,
  iGetDynamicDataStoresSuccessResponse,
  iGetGatedContentForClaimPayload,
  iGetOnChainDynamicStoreSuccessResponse,
  iGetOnChainDynamicStoreValueSuccessResponse,
  iGetOnChainDynamicStoreValuesPaginatedPayload,
  iGetOnChainDynamicStoreValuesPaginatedSuccessResponse,
  iGetOnChainDynamicStoresByCreatorSuccessResponse,
  iGetPluginErrorsPayload,
  iGetPluginPayload,
  iGetPluginsPayload,
  iGetReservedClaimCodesPayload,
  iGetReservedClaimCodesSuccessResponse,
  iGetSIWBBRequestsForDeveloperAppPayload,
  iGetSIWBBRequestsForDeveloperAppSuccessResponse,
  iGetSearchPayload,
  iGetSearchSuccessResponse,
  iGetSignInChallengePayload,
  iGetSignInChallengeSuccessResponse,
  iGetStatusPayload,
  type iGetStatusSuccessResponseInput,
  iGetSwapActivitiesPayload,
  iGetSwapActivitiesSuccessResponse,
  iGetSwapAssetsPayload,
  iGetSwapAssetsSuccessResponse,
  iGetSwapBalancesPayload,
  iGetSwapBalancesSuccessResponse,
  iGetSwapChainsPayload,
  iGetSwapChainsSuccessResponse,
  iGetSwapStatusPayload,
  iGetSwapStatusSuccessResponse,
  iGetSkipAssetsPayload,
  iGetSkipAssetsSuccessResponse,
  iGetSkipBalancesPayload,
  iGetSkipBalancesSuccessResponse,
  iGetSkipChainsPayload,
  iGetSkipChainsSuccessResponse,
  iGetSkipTxStatusPayload,
  iGetSkipTxStatusSuccessResponse,
  iGetIntentsPayload,
  iGetIntentsSuccessResponse,
  iFilterCollectionApprovalsPayload,
  iFilterCollectionApprovalsSuccessResponse,
  iTrackSwapPayload,
  iTrackSwapSuccessResponse,
  iTrackSkipTxPayload,
  iTrackSkipTxSuccessResponse,
  iGetTokensFromFaucetPayload,
  iGetTokensFromFaucetSuccessResponse,
  iGetUserBalancesPayload,
  iGetUserBalancesSuccessResponse,
  GetUserBalancesSuccessResponse,
  iGetAllListingsPayload,
  iGetAllListingsSuccessResponse,
  GetAllListingsSuccessResponse,
  iGetCollectionOffersPayload,
  iGetCollectionOffersSuccessResponse,
  GetCollectionOffersSuccessResponse,
  iGetListingsForTokenIdPayload,
  iGetListingsForTokenIdSuccessResponse,
  GetListingsForTokenIdSuccessResponse,
  iGetOffersForTokenIdPayload,
  iGetOffersForTokenIdSuccessResponse,
  GetOffersForTokenIdSuccessResponse,
  iGetOrderbookDepthPayload,
  iGetOrderbookDepthSuccessResponse,
  GetOrderbookDepthSuccessResponse,
  iGetCandlestickDataPayload,
  iGetCandlestickDataSuccessResponse,
  GetCandlestickDataSuccessResponse,
  iGetLiquidityPairPriceHistoryPayload,
  iGetLiquidityPairPriceHistorySuccessResponse,
  GetLiquidityPairPriceHistorySuccessResponse,
  iGetPoolsBatchPayload,
  iGetPoolsBatchSuccessResponse,
  GetPoolsBatchSuccessResponse,
  iGetVoteByProposalIdPayload,
  iGetVoteByProposalIdSuccessResponse,
  GetVoteByProposalIdSuccessResponse,
  iGetVotesByCollectionPayload,
  iGetVotesByCollectionSuccessResponse,
  GetVotesByCollectionSuccessResponse,
  iGetVotesByVoterPayload,
  iGetVotesByVoterSuccessResponse,
  GetVotesByVoterSuccessResponse,
  iGetPredictionsPayload,
  iGetPredictionsSuccessResponse,
  GetPredictionsSuccessResponse,
  iGetPredictionDetailPayload,
  iGetPredictionDetailSuccessResponse,
  GetPredictionDetailSuccessResponse,
  iGetPredictionPricesPayload,
  iGetPredictionPricesSuccessResponse,
  GetPredictionPricesSuccessResponse,
  iBroadcastTxEvmPayload,
  iBroadcastTxEvmSuccessResponse,
  BroadcastTxEvmSuccessResponse,
  iSimulateTxEvmPayload,
  iSimulateTxEvmSuccessResponse,
  SimulateTxEvmSuccessResponse,
  iGetUtilityPagePayload,
  iGetUtilityPagesPayload,
  iOauthRevokePayload,
  iPerformStoreActionBatchWithBodyAuthPayload,
  iPerformStoreActionSingleWithBodyAuthPayload,
  iRotateApiKeyPayload,
  iRotateSIWBBRequestPayload,
  iRotateSIWBBRequestSuccessResponse,
  iScheduleTokenRefreshPayload,
  iSearchClaimsPayload,
  iSearchDeveloperAppsPayload,
  iSearchDynamicDataStoresPayload,
  iSearchPluginsPayload,
  iSearchUtilityPagesPayload,
  iSignOutPayload,
  iSignOutSuccessResponse,
  iSimulateClaimPayload,
  iSimulateClaimSuccessResponse,
  iSimulateTxPayload,
  iSimulateTxSuccessResponse,
  iUpdateAccountInfoPayload,
  iUpdateAccountInfoSuccessResponse,
  iUpdateClaimPayload,
  iUpdateDeveloperAppPayload,
  iUpdateDynamicDataStorePayload,
  iUpdateDynamicDataStoreSuccessResponse,
  iUpdatePluginPayload,
  iUpdateUtilityPagePayload,
  iVerifySignInPayload,
  iVerifySignInSuccessResponse
} from './requests/requests.js';
import { BitBadgesApiRoutes } from './requests/routes.js';
import {
  GetClaimActivityForUserSuccessResponse,
  GetCollectionAmountTrackersSuccessResponse,
  GetCollectionChallengeTrackersSuccessResponse,
  GetCollectionClaimsSuccessResponse,
  GetCollectionListingsSuccessResponse,
  GetCollectionOwnersSuccessResponse,
  GetCollectionSuccessResponse,
  GetCollectionTransferActivitySuccessResponse,
  GetPointsActivityForUserSuccessResponse,
  GetSiwbbRequestsForUserSuccessResponse,
  GetTokenMetadataSuccessResponse,
  GetTokensViewForUserSuccessResponse,
  GetTransferActivityForUserSuccessResponse,
  iGetClaimActivityForUserPayload,
  iGetClaimActivityForUserSuccessResponse,
  iGetCollectionAmountTrackersPayload,
  iGetCollectionAmountTrackersSuccessResponse,
  iGetCollectionChallengeTrackersPayload,
  iGetCollectionChallengeTrackersSuccessResponse,
  iGetCollectionClaimsSuccessResponse,
  iGetCollectionListingsPayload,
  iGetCollectionListingsSuccessResponse,
  iGetCollectionOwnersPayload,
  iGetCollectionOwnersSuccessResponse,
  iGetCollectionPayload,
  iGetCollectionSuccessResponse,
  iGetCollectionTransferActivityPayload,
  iGetCollectionTransferActivitySuccessResponse,
  iGetPointsActivityForUserPayload,
  iGetPointsActivityForUserSuccessResponse,
  iGetSiwbbRequestsForUserPayload,
  iGetSiwbbRequestsForUserSuccessResponse,
  iGetTokenMetadataSuccessResponse,
  iGetTokensViewForUserPayload,
  iGetTokensViewForUserSuccessResponse,
  iGetTransferActivityForUserPayload,
  iGetTransferActivityForUserSuccessResponse
} from './requests/wrappers.js';

/**
 * This is the BitBadgesAPI class which provides all typed API calls to the BitBadges API.
 * See official documentation for more details and examples. Must pass in a valid API key.
 *
 * convertFunction is used to convert any responses returned by the API to your desired NumberType.
 * Defaults to BigIntify when omitted.
 * ```typescript
 * import { BigIntify, Stringify, Numberify, BitBadgesAPI } from "bitbadges";
 * const api = new BitBadgesAPI({ convertFunction: BigIntify, apiKey: '...' });
 * const collections = await api.getCollections({ collectionsToFetch: [{ collectionId: '1' }] });
 * ```
 *
 * By default, we use the official API URL (https://api.bitbadges.io). You can override this by passing in a custom apiUrl.
 *
 * @category API
 *
 * @see [BitBadges API Documentation](https://docs.bitbadges.io/api)
 */
export class BitBadgesAPI<T extends NumberType = bigint> extends BaseBitBadgesApi<T> {
  /**
   * Dedupe set for legacy /skip/* deprecation warnings. Each old method
   * warns at most once per process so dev tooling doesn't flood logs.
   * Static because the warning is global to the SDK, not per-instance.
   */
  private static readonly warnedLegacySkipMethods = new Set<string>();

  constructor(apiDetails: iBitBadgesApi<T> = {}) {
    super(apiDetails);
  }

  /**
   * Gets the current status details about the blockchain / indexer (gas, block height, etc).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/status`
   * - **SDK Function Call**: `await api.getStatus();`
   *
   * @example
   * ```typescript
   * const res = await api.getStatus();
   * console.log(res);
   * ```
   * */
  public async getStatus(
    payload?: iGetStatusPayload,
    options?: { autoSyncProtocolVersion?: boolean }
  ): Promise<GetStatusSuccessResponse<T>> {
    try {
      const isBitBadgesChain = payload?.chain === undefined || payload.chain === 'BitBadges';
      const statusSeq = isBitBadgesChain ? this.nextStatusRequestSeq() : 0;

      await assertValidApiPayload('iGetStatusPayload', payload ?? {});

      const response = await this.axios.get<iGetStatusSuccessResponseInput<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetStatusRoute()}`,
        {
          params: payload
        }
      );
      const result = new GetStatusSuccessResponse(response.data).convert(this.ConvertFunction);

      // Update per-instance BitBadges status tracking with monotonic sequence protection.
      // Global default syncing is strictly opt-in (`autoSyncProtocolVersion: true`) so
      // concurrent mainnet/testnet instances and SSR requests never race on shared globals.
      if (isBitBadgesChain) {
        const applied = this.recordBitBadgesStatus(statusSeq, result);
        const shouldAutoSyncGlobal =
          options?.autoSyncProtocolVersion !== undefined
            ? options.autoSyncProtocolVersion
            : this.autoSyncProtocolVersion === true;
        if (applied && shouldAutoSyncGlobal) {
          syncProtocolVersionFromStatus(result);
        }
      }
      return result;
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Search collections, tokens, accounts based on a search value.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/search/:searchValue`
   * - **SDK Function Call**: `await api.getSearchResults(searchValue);`
   *
   * @example
   * ```typescript
   * const res = await api.getSearchResults('vitalik.eth', {  noCollections: true });
   * console.log(res);
   * ```
   */
  public async getSearchResults(searchValue: string, payload?: iGetSearchPayload<NumberType>): Promise<GetSearchSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetSearchPayload', payload ?? {});

      const response = await this.axios.post<iGetSearchSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.SearchRoute(searchValue)}`,
        payload
      );
      return new GetSearchSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * This function retrieves collections and accompanying details. Consider using the `getCollectionsAndUpdate` function instead for native support in handling paginations, appending metadata, and more.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collections`
   * - **Tutorial**: Refer to the [BitBadges API documentation](https://docs.bitbadges.io/api) on the official documentation.
   *
   * @example
   * ```typescript
   * const res = await api.getCollections([{ collectionId, metadataToFetch: { tokenIds: [{ start: 1n, end: 10n }] } }]);
   * const collection = res.collections[0];
   * ```
   */
  public async getCollections(payload: iGetCollectionsPayload): Promise<GetCollectionsSuccessResponse<T>> {
    return await BitBadgesCollection.GetCollections(this, payload);
  }

  /**
   * Gets the owners for a specific token in a collection
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/:tokenId/owners`
   * - **SDK Function Call**: `await api.getOwners(collectionId, tokenId, payload);`
   *
   * @example
   * ```typescript
   * const res = await api.getOwners(collectionId, tokenId, { bookmark: 'prev' });
   * console.log(res);
   * ```
   */
  public async getOwners(collectionId: CollectionId, tokenId: NumberType, payload: iGetOwnersPayload): Promise<GetOwnersSuccessResponse<T>> {
    return await BitBadgesCollection.GetOwners<T>(this, collectionId, tokenId, payload);
  }

  /**
   * Gets the balance document for a specific address in a collection
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/balance/:address` (also accepts `POST` as an alias)
   * - **SDK Function Call**: `await api.getBalanceByAddress(collectionId, address);`
   *
   * @example
   * ```typescript
   * const res = await api.getBalanceByAddress(collectionId, address);
   * console.log(res);
   * ```
   */
  public async getBalanceByAddress(
    collectionId: CollectionId,
    address: NativeAddress,
    payload?: iGetBalanceByAddressPayload
  ): Promise<GetBalanceByAddressSuccessResponse<T>> {
    return await BitBadgesCollection.GetBalanceByAddress(this, collectionId, address, payload);
  }

  /**
   * Gets the balance for an address at the current time. This is a streamlined version of
   * getBalanceByAddress.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/:tokenId/balance/:address`
   * - **SDK Function Call**: `await api.getBalanceByAddress(collectionId, tokenId, address);`
   *
   * @example
   * ```typescript
   * const res = await api.getBalanceByAddress(collectionId, tokenId, address);
   * console.log(res);
   * ```
   */
  public async getBalanceByAddressSpecificToken(
    collectionId: CollectionId,
    tokenId: NumberType,
    address: NativeAddress,
    payload?: iGetBalanceByAddressPayload,
    options?: { time?: NumberType }
  ): Promise<GetBalanceByAddressSpecificTokenSuccessResponse<T>> {
    try {
      await assertValidModelPayload('iGetBalanceByAddressPayload', payload ?? {});

      const baseUrl = `${this.BACKEND_URL}${BitBadgesApiRoutes.GetBalanceByAddressSpecificTokenRoute(collectionId, address, tokenId)}`;
      const url = options?.time !== undefined ? `${baseUrl}?time=${options.time.toString()}` : baseUrl;
      const response = await this.axios.get<iGetBalanceByAddressSpecificTokenSuccessResponse<string>>(url);
      return new GetBalanceByAddressSpecificTokenSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the activity for a specific token in a collection
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/:tokenId/activity`
   * - **SDK Function Call**: `await api.getTokenActivity(collectionId, tokenId, payload);`
   *
   * @example
   * ```typescript
   * const res = await api.getTokenActivity(collectionId, tokenId, { bookmark: 'prev' });
   * console.log(res);
   * ```
   */
  public async getTokenActivity(
    collectionId: CollectionId,
    tokenId: NumberType,
    payload: iGetTokenActivityPayload
  ): Promise<GetTokenActivitySuccessResponse<T>> {
    return await BitBadgesCollection.GetTokenActivity<T>(this, collectionId, tokenId, payload);
  }

  /**
   * Triggers a metadata refresh for a specific collection. BitBadges API uses a refresh queue system for fetching anything off-chain.
   * This will refetch any details for the collection (such as metadata, balances, approval details, etc).
   * Note it will reject if recently refreshed. Uses a cooldown of 5 minutes.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/refresh`
   * - **SDK Function Call**: `await api.refreshMetadata(collectionId, payload);`
   *
   * @example
   * ```typescript
   * const res = await api.refreshMetadata(collectionId);
   * console.log(res);
   * ```
   */
  public async refreshMetadata(collectionId: CollectionId, payload?: iRefreshMetadataPayload): Promise<RefreshMetadataSuccessResponse> {
    return await BitBadgesCollection.RefreshMetadata(this, collectionId, payload);
  }

  /**
   * For password based approvals, we hand out codes behind the scenes whenever a user requests a password.
   * This is to prevent replay attacks on the blockchain. This API call will return a valid code if a valid password is provided.
   *
   * Each address is limited to one code per password. If the password is provided again, they will receive the same code.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/claims/complete/:claimId/:address`
   * - **SDK Function Call**: `await api.completeClaim(claimId, address, { ...body });`
   * - **Authentication**: Must be signed in.
   *
   * @example
   * ```typescript
   * const res = await api.completeClaim(claimId, address, { ...body });
   * console.log(res);
   * ```
   */
  public async completeClaim(claimId: string, address: string, payload: iCompleteClaimPayload): Promise<CompleteClaimSuccessResponse> {
    try {
      await assertValidApiPayload('iCompleteClaimPayload', payload ?? {});

      if (!claimId) {
        throw new Error('claimId is required');
      }

      const response = await this.axios.post<iCompleteClaimSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CompleteClaimRoute(claimId, address)}`,
        payload
      );
      return new CompleteClaimSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Simulates a claim attempt. A success response means the claim is valid and can be completed.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/claims/simulate/:claimId/:address`
   * - **SDK Function Call**: `await api.simulateClaim(claimId, address, { ...body });`
   * - **Authentication**: Must be signed in.
   *
   * @example
   * ```typescript
   * const res = await api.simulateClaim(claimId, address, { ...body });
   * console.log(res);
   * ```
   */
  public async simulateClaim(claimId: string, address: string, payload: iSimulateClaimPayload): Promise<SimulateClaimSuccessResponse> {
    try {
      await assertValidApiPayload('iSimulateClaimPayload', payload ?? {});

      if (!claimId) {
        throw new Error('claimId is required');
      }

      const response = await this.axios.post<iSimulateClaimSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.SimulateClaimRoute(claimId, address)}`,
        payload
      );
      return new SimulateClaimSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * For on-chain claims where codes are "reserved" for a specific address, this function will return all codes reserved.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/claims/reserved/:claimId/:address`
   * - **SDK Function Call**: `await api.getReservedClaimCodes(claimId, address, { ...body });`
   * - **Authentication**: Must be signed in.
   *
   * @example
   * ```typescript
   * const res = await api.getReservedClaimCodes(claimId, address, { ...body });
   * console.log(res);
   * ```
   */
  public async getReservedClaimCodes(
    claimId: string,
    address: string,
    payload: iGetReservedClaimCodesPayload
  ): Promise<GetReservedClaimCodesSuccessResponse> {
    try {
      await assertValidApiPayload('iGetReservedClaimCodesPayload', payload ?? {});

      if (!claimId) {
        throw new Error('claimId is required');
      }

      const response = await this.axios.post<iGetReservedClaimCodesSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetReservedClaimCodesRoute(claimId, address)}`,
        payload
      );
      return new GetReservedClaimCodesSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the status of a claim attempt.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/claims/status/:claimId`
   * - **SDK Function Call**: `await api.getClaimAttemptStatus(claimAttemptId);`
   *
   * @example
   * ```typescript
   * const res = await api.getClaimAttemptStatus(claimAttemptId);
   * console.log(res);
   * ```
   */
  public async getClaimAttemptStatus(claimAttemptId: string): Promise<GetClaimAttemptStatusSuccessResponse> {
    try {
      await assertApiString(claimAttemptId);
      if (!claimAttemptId) {
        throw new Error('claimAttemptId is required');
      }

      const response = await this.axios.post<iGetClaimAttemptStatusSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetClaimAttemptStatusRoute(claimAttemptId)}`
      );
      return new GetClaimAttemptStatusSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets accounts and accompying details.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/users`
   * - **SDK Function Call**: `await api.getAccounts(payload);`
   * - **Tutorial**: See the [BitBadges API documentation](https://docs.bitbadges.io/api) on the official docs.
   * - **Authentication**: Must be signed in, if fetching private information such as private lists or auth codes. If fetching public information only, no sign in required.
   *
   * @example
   * ```typescript
   * const res = await api.getAccounts([{ address }]);
   * console.log(res);
   * ```
   *
   * @note
   * This function is used to fetch accounts and their details. It is your responsibility to join the data together (paginations, etc).
   * Use getAccountsAndUpdate for a more convenient way to handle paginations and appending metadata.
   */
  public async getAccounts(payload: iGetAccountsPayload): Promise<GetAccountsSuccessResponse<T>> {
    return await BitBadgesUserInfo.GetAccounts(this, payload);
  }

  /**
   * Gets an account by address or username.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/user`
   * - **SDK Function Call**: `await api.getAccount({ address: '...', username: '...' });`
   *
   * @example
   * ```typescript
   * const res = await api.getAccount({ address: '...', username: '...' });
   * console.log(res);
   * ```
   */
  public async getAccount(payload: iGetAccountPayload): Promise<GetAccountSuccessResponse<T>> {
    return await BitBadgesUserInfo.GetAccount(this, payload);
  }

  /**
   * Gets the BitBadges-standard balance docs for a user.
   *
   * Lean alternative to fetching `/users` with a `tokensCollected` view —
   * returns only the balance docs (no account wrapper, no metadata).
   * Use this when you just need the balances and want to skip the
   * full account-fetch round trip.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/account/:address/balances`
   * - **SDK Function Call**: `await api.getUserBalances(address, { bookmark, limit });`
   *
   * @example
   * ```typescript
   * const res = await api.getUserBalances("bb1...", { limit: 100 });
   * console.log(res.docs, res.pagination);
   * ```
   */
  public async getUserBalances(address: NativeAddress, payload?: iGetUserBalancesPayload): Promise<GetUserBalancesSuccessResponse<T>> {
    try {
      const safePayload: iGetUserBalancesPayload = payload ?? {};
      await assertValidApiPayload('iGetUserBalancesPayload', safePayload);

      const response = await this.axios.get<iGetUserBalancesSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetUserBalancesRoute(address)}`,
        { params: safePayload }
      );
      return new GetUserBalancesSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Checks if the user is signed in.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/auth/status`
   * - **SDK Function Call**: `await api.checkIfSignedIn(payload);`
   * - **Tutorial**: See Authentication tutorial on the official docs.
   */
  public async checkIfSignedIn(payload?: iCheckSignInStatusPayload): Promise<CheckSignInStatusSuccessResponse> {
    try {
      await assertValidApiPayload('iCheckSignInStatusPayload', payload ?? {});

      const response = await this.axios.post<iCheckSignInStatusSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CheckIfSignedInRoute()}`,
        payload
      );
      return new CheckSignInStatusSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Broadcasts a transaction to the blockchain.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/broadcast`
   * - **SDK Function Call**: `await api.broadcastTx(payload);`
   * - **Tutorial**: See Broadcasting Transactions tutorial on the official docs.
   *
   * Also, consider checking out [Broadcast UI](https://bitbadges.io/dev/broadcast), so you can simply copy and paste your transaction to a UI. All signing, API communication, etc is outsourced to the UI.
   */
  public async broadcastTx(payload: iBroadcastTxPayload | string): Promise<BroadcastTxSuccessResponse> {
    try {
      // const validateRes: typia.IValidation<iBroadcastTxPayload> = typia.validate<iBroadcastTxPayload>(payload ?? {});
      // if (!validateRes.success) {
      //   throw new Error('Invalid payload: ' + JSON.stringify(validateRes.errors));
      // }

      const response = await this.axios.post<iBroadcastTxSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.BroadcastTxRoute()}`, payload);
      return new BroadcastTxSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Simulates a transaction on the blockchain.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/simulate`
   * - **SDK Function Call**: `await api.simulateTx(payload);`
   * - **Tutorial**: See Broadcasting Transactions tutorial on the official docs.
   *
   * This means that it will return the gas used and any errors that occur on a dry run. Should be used before broadcasting a transaction. Does not require signatures.
   */
  public async simulateTx(payload: iSimulateTxPayload | string): Promise<SimulateTxSuccessResponse> {
    try {
      // const validateRes: typia.IValidation<iSimulateTxPayload> = typia.validate<iSimulateTxPayload>(payload ?? {});
      // if (!validateRes.success) {
      //   throw new Error('Invalid payload: ' + JSON.stringify(validateRes.errors));
      // }

      const response = await this.axios.post<iSimulateTxSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.SimulateTxRoute()}`, payload);
      return new SimulateTxSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets and verifies a SIWBB request.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/siwbbRequest`
   * - **SDK Function Call**: `await api.exchangeSIWBBAuthorizationCode(payload);`
   */
  public async exchangeSIWBBAuthorizationCode(
    payload?: iExchangeSIWBBAuthorizationCodePayload
  ): Promise<ExchangeSIWBBAuthorizationCodeSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iExchangeSIWBBAuthorizationCodePayload', payload ?? {});

      const response = await this.axios.post<iExchangeSIWBBAuthorizationCodeSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.ExchangeSIWBBAuthorizationCodesRoute()}`,
        payload
      );
      return new ExchangeSIWBBAuthorizationCodeSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the SIWBB requests for a specific developer app.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/developerApps/siwbbRequests`
   * - **SDK Function Call**: `await api.getSIWBBRequestsForDeveloperApp(payload);`
   */
  public async getSIWBBRequestsForDeveloperApp(
    payload: iGetSIWBBRequestsForDeveloperAppPayload
  ): Promise<GetSIWBBRequestsForDeveloperAppSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetSIWBBRequestsForDeveloperAppPayload', payload ?? {});

      const response = await this.axios.get<iGetSIWBBRequestsForDeveloperAppSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSIWBBRequestsForDeveloperAppRoute()}`,
        { params: payload }
      );
      return new GetSIWBBRequestsForDeveloperAppSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates a SIWBB request.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/siwbbRequest`
   * - **SDK Function Call**: `await api.createSIWBBRequest(payload);`
   */
  public async createSIWBBRequest(payload?: iCreateSIWBBRequestPayload): Promise<CreateSIWBBRequestSuccessResponse> {
    try {
      await assertValidApiPayload('iCreateSIWBBRequestPayload', payload ?? {});

      const response = await this.axios.post<iCreateSIWBBRequestSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDSIWBBRequestRoute()}`,
        payload
      );
      return new CreateSIWBBRequestSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Rotates a SIWBB request.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/siwbbRequest/rotate`
   * - **SDK Function Call**: `await api.rotateSIWBBRequest(payload);`
   */
  public async rotateSIWBBRequest(payload: iRotateSIWBBRequestPayload): Promise<RotateSIWBBRequestSuccessResponse> {
    try {
      await assertValidApiPayload('iRotateSIWBBRequestPayload', payload ?? {});

      const response = await this.axios.post<iRotateSIWBBRequestSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.RotateSIWBBRequestRoute()}`,
        payload
      );
      return new RotateSIWBBRequestSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes a SIWBB request.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/siwbbRequest`
   * - **SDK Function Call**: `await api.deleteSIWBBRequest(payload);`
   * - **Authentication**: Must be signed in and the owner of the requesy.
   */
  public async deleteSIWBBRequest(payload?: iDeleteSIWBBRequestPayload): Promise<DeleteSIWBBRequestSuccessResponse> {
    try {
      await assertValidApiPayload('iDeleteSIWBBRequestPayload', payload ?? {});

      const response = await this.axios.delete<iDeleteSIWBBRequestSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDSIWBBRequestRoute()}`,
        { data: payload }
      );
      return new DeleteSIWBBRequestSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the refresh status for a collection. Used to track if any errors occur during a refresh, or if it is in the queue or not.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/refreshStatus`
   * - **SDK Function Call**: `await api.getRefreshStatus(payload);`
   */
  public async getRefreshStatus(collectionId: CollectionId): Promise<RefreshStatusSuccessResponse<NumberType>> {
    return await BitBadgesCollection.GetRefreshStatus(this, collectionId);
  }

  /**
   * Filters tokens in a collection based on multiple filter values.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/filter`
   * - **SDK Function Call**: `await api.FilterTokensInCollection(payload);`
   */
  public async FilterTokensInCollection(
    collectionId: CollectionId,
    payload: iFilterTokensInCollectionPayload
  ): Promise<FilterTokensInCollectionSuccessResponse<T>> {
    return await BitBadgesCollection.FilterTokensInCollection(this, collectionId, payload);
  }

  /**
   * Gets the claim by ID.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/claims`
   * - **SDK Function Call**: `await api.getClaims(payload);`
   *
   * @example
   * ```typescript
   * const res = await api.getClaims(payload);
   * console.log(res);
   * ```
   */
  public async getClaims(payload: iGetClaimsPayloadV1): Promise<GetClaimsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetClaimsPayloadV1', payload ?? {});

      const response = await this.axios.post<iGetClaimsSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetClaimsRoute()}`, payload);
      return new GetClaimsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Searches for claims.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/claims/search`
   * - **SDK Function Call**: `await api.searchClaims(payload);`
   */
  public async searchClaims(payload: iSearchClaimsPayload): Promise<SearchClaimsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iSearchClaimsPayload', payload ?? {});

      const response = await this.axios.get<SearchClaimsSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.SearchClaimsRoute()}`, {
        params: payload
      });
      return new SearchClaimsSuccessResponse<T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates a claim.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/claims`
   * - **SDK Function Call**: `await api.createClaim(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async createClaims(payload: iCreateClaimPayload): Promise<CreateClaimSuccessResponse> {
    try {
      await assertValidApiPayload('iCreateClaimPayload', payload ?? {});

      const response = await this.axios.post<CreateClaimSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDClaimsRoute()}`, payload);
      return new CreateClaimSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes a claim.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/claims`
   * - **SDK Function Call**: `await api.deleteClaim(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async deleteClaims(payload: iDeleteClaimPayload): Promise<DeleteClaimSuccessResponse> {
    try {
      await assertValidApiPayload('iDeleteClaimPayload', payload ?? {});

      const response = await this.axios.delete<DeleteClaimSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDClaimsRoute()}`, {
        data: payload
      });
      return new DeleteClaimSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Update an claim.
   *
   * @remarks
   * - **API Route**: `PUT /api/v0/claims`
   * - **SDK Function Call**: `await api.updateClaim(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async updateClaims(payload: iUpdateClaimPayload): Promise<UpdateClaimSuccessResponse> {
    try {
      await assertValidApiPayload('iUpdateClaimPayload', payload ?? {});

      const response = await this.axios.put<UpdateClaimSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDClaimsRoute()}`, payload);
      return new UpdateClaimSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Revokes an access token for a user.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/siwbb/token/revoke`
   * - **SDK Function Call**: `await api.oauthRevoke(payload);`
   */
  public async revokeOauthAuthorization(payload: iOauthRevokePayload): Promise<OauthRevokeSuccessResponse> {
    try {
      await assertValidApiPayload('iOauthRevokePayload', payload ?? {});

      const response = await this.axios.post<OauthRevokeSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.OauthRevokeRoute()}`, payload);
      return new OauthRevokeSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get the gated content for a claim.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/claims/gatedContent/{claimId}`
   * - **SDK Function Call**: `await api.getGatedContentForClaim(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async getGatedContentForClaim(
    claimId: string,
    payload?: iGetGatedContentForClaimPayload
  ): Promise<GetGatedContentForClaimSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetGatedContentForClaimPayload', payload ?? {});

      const response = await this.axios.get<GetGatedContentForClaimSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetGatedContentForClaimRoute(claimId)}`,
        { params: payload }
      );
      return new GetGatedContentForClaimSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Performs an action for a dynamicStore.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/storeActions/single`
   * - **SDK Function Call**: `await api.performStoreAction(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async performStoreAction(payload: iPerformStoreActionSingleWithBodyAuthPayload): Promise<PerformStoreActionSuccessResponse> {
    try {
      await assertValidApiPayload('iPerformStoreActionSingleWithBodyAuthPayload', payload ?? {});

      const response = await this.axios.post<PerformStoreActionSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.PerformStoreActionSingleWithBodyAuthRoute()}`,
        payload
      );
      return new PerformStoreActionSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Performs multiple actions for a dynamicStore in batch.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/storeActions/batch`
   * - **SDK Function Call**: `await api.performBatchStoreAction(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async performBatchStoreAction(payload: iPerformStoreActionBatchWithBodyAuthPayload): Promise<BatchStoreActionSuccessResponse> {
    try {
      await assertValidApiPayload('iPerformStoreActionBatchWithBodyAuthPayload', payload ?? {});

      const response = await this.axios.post<PerformStoreActionSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.PerformStoreActionBatchWithBodyAuthRoute()}`,
        {
          ...payload
        }
      );
      return new BatchStoreActionSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get dynamic data store activity
   *
   * @remarks
   * - **API Route**: `GET /api/v0/dynamicStores/activity`
   * - **SDK Function Call**: `await api.getDynamicDataActivity(payload);`
   */
  public async getDynamicDataActivity(payload: iGetDynamicDataActivityPayload): Promise<GetDynamicDataActivitySuccessResponse> {
    try {
      const response = await this.axios.get<GetDynamicDataActivitySuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDynamicDataStoreActivityRoute()}`,
        { params: payload }
      );
      return new GetDynamicDataActivitySuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets dynamic data stores.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/dynamicStores/fetch`
   * - **SDK Function Call**: `await api.getDynamicDataStores(payload);`
   */
  public async getDynamicDataStores<Q extends DynamicDataHandlerType, NumberType>(
    payload: iGetDynamicDataStoresPayload
  ): Promise<GetDynamicDataStoresSuccessResponse<Q, T>> {
    try {
      await assertValidApiPayload('iGetDynamicDataStoresPayload', payload ?? {});

      const response = await this.axios.post<iGetDynamicDataStoresSuccessResponse<Q, string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDynamicDataStoresRoute()}`,
        payload
      );
      return new GetDynamicDataStoresSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Searches dynamic data stores.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/dynamicStores/search`
   * - **SDK Function Call**: `await api.searchDynamicDataStores(payload);`
   */
  public async searchDynamicDataStores<Q extends DynamicDataHandlerType>(
    payload: iSearchDynamicDataStoresPayload
  ): Promise<SearchDynamicDataStoresSuccessResponse<Q, T>> {
    try {
      await assertValidApiPayload('iSearchDynamicDataStoresPayload', payload ?? {});

      const response = await this.axios.get<SearchDynamicDataStoresSuccessResponse<Q, NumberType>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.SearchDynamicDataStoresRoute()}`,
        { params: payload }
      );
      return new SearchDynamicDataStoresSuccessResponse<Q, NumberType>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets utility pages.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/utilityPages/fetch`
   * - **SDK Function Call**: `await api.getUtilityPages(payload);`
   */
  public async getUtilityPages(payload: iGetUtilityPagesPayload): Promise<GetUtilityPagesSuccessResponse<T>> {
    try {
      const response = await this.axios.post<GetUtilityPagesSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetUtilityPagesRoute()}`,
        payload
      );
      return new GetUtilityPagesSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Searches for utility pages.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/utilityPages/search`
   * - **SDK Function Call**: `await api.searchUtilityPages(payload);`
   */
  public async searchUtilityPages(payload: iSearchUtilityPagesPayload): Promise<SearchUtilityPagesSuccessResponse<T>> {
    try {
      const response = await this.axios.get<SearchUtilityPagesSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.SearchUtilityPagesRoute()}`,
        { params: payload }
      );
      return new SearchUtilityPagesSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates a utility page.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/utilityPages`
   * - **SDK Function Call**: `await api.createUtilityPage(payload);`
   */
  public async createUtilityPage(payload: iCreateUtilityPagePayload<T>): Promise<CreateUtilityPageSuccessResponse<T>> {
    try {
      const response = await this.axios.post<CreateUtilityPageSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDUtilityPagesRoute()}`,
        payload
      );
      return new CreateUtilityPageSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Updates a utility page.
   *
   * @remarks
   * - **API Route**: `PUT /api/v0/utilityPages`
   * - **SDK Function Call**: `await api.updateUtilityPage(payload);`
   */
  public async updateUtilityPage(payload: iUpdateUtilityPagePayload<T>): Promise<UpdateUtilityPageSuccessResponse<T>> {
    try {
      const response = await this.axios.put<UpdateUtilityPageSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDUtilityPagesRoute()}`,
        payload
      );
      return new UpdateUtilityPageSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes a utility page.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/utilityPages`
   * - **SDK Function Call**: `await api.deleteUtilityPage(payload);`
   */
  public async deleteUtilityPage(payload: iDeleteUtilityPagePayload): Promise<DeleteUtilityPageSuccessResponse> {
    try {
      const response = await this.axios.delete<DeleteUtilityPageSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDUtilityPagesRoute()}`, {
        data: payload
      });
      return new DeleteUtilityPageSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets claim attempts.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/claims/:claimId/attempts`
   * - **SDK Function Call**: `await api.getClaimAttempts(claimId, payload);`
   */
  public async getClaimAttempts(claimId: string, payload: iGetClaimAttemptsPayload): Promise<GetClaimAttemptsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetClaimAttemptsPayload', payload ?? {});

      const response = await this.axios.get<GetClaimAttemptsSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetClaimAttemptsRoute(claimId)}`,
        { params: payload }
      );
      return new GetClaimAttemptsSuccessResponse<T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Checks whether one address has completed a claim, and which claim numbers it won.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/claims/:claimId/attempts?address=`
   * - **SDK Function Call**: `await api.checkClaimSuccess(claimId, address);`
   *
   * This used to call `/api/v0/claims/success/:claimId/:address`, which the
   * indexer removed in a deprecation sweep, so every call 404'd. The successful
   * attempts for one address answer the same question, so the method keeps its
   * shape and reads them instead: `total` is the success count and each
   * attempt carries its claim number.
   *
   * One caveat the old route did not have: a claim whose `numUses` plugin sets
   * `hideCurrentState` rejects this for anyone but the claim's manager, rather
   * than reporting zero.
   */
  public async checkClaimSuccess(claimId: string, address: NativeAddress): Promise<CheckClaimSuccessSuccessResponse> {
    try {
      const attempts = await this.getClaimAttempts(claimId, { address });
      const claimNumbers = attempts.docs.map((doc) => Number(doc.claimNumber)).filter((n) => Number.isFinite(n));
      return new CheckClaimSuccessSuccessResponse({
        successCount: attempts.total !== undefined ? Number(attempts.total) : claimNumbers.length,
        claimNumbers
      });
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }
  /**
   * Gets Sign-In with BitBadges (SIWBB) requests (authentication requests)
   * for a user.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/account/:address/requests/siwbb`
   * - **SDK Function Call**: `await api.getSiwbbRequestsForUser(address, {  });`
   *
   * @example
   * ```typescript
   * const res = await api.getSiwbbRequestsForUser("bb1...", { });
   * console.log(res);
   * ```
   * */
  public async getSiwbbRequestsForUser(
    address: NativeAddress,
    payload: iGetSiwbbRequestsForUserPayload
  ): Promise<GetSiwbbRequestsForUserSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetSiwbbRequestsForUserPayload', payload);

      const response = await this.axios.get<iGetSiwbbRequestsForUserSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSiwbbRequestsForUserRoute(address)}`,
        {
          params: payload
        }
      );
      return new GetSiwbbRequestsForUserSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets transfer activity for a specific user.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/account/:address/activity/tokens`
   * - **SDK Function Call**: `await api.getTransferActivityForUser(address, { });`
   *
   * @example
   * ```typescript
   * const res = await api.getTransferActivityForUser("bb1...", { });
   * console.log(res);
   * ```
   * */
  public async getTransferActivityForUser(
    address: NativeAddress,
    payload: iGetTransferActivityForUserPayload
  ): Promise<GetTransferActivityForUserSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetTransferActivityForUserPayload', payload);

      const response = await this.axios.get<iGetTransferActivityForUserSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetTransferActivityForUserRoute(address)}`,
        {
          params: payload
        }
      );
      return new GetTransferActivityForUserSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets tokens for a specific user. Specify the viewType to determine what
   * tokens to retrieve.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/account/:address/tokens`
   * - **SDK Function Call**: `await api.getTokensViewForUser(address, { viewType });`
   *
   * @example
   * ```typescript
   * const res = await api.getTokensViewForUser("bb1...", { viewType: "collected" });
   * console.log(res);
   * ```
   * */
  public async getTokensViewForUser(
    address: NativeAddress,
    payload: iGetTokensViewForUserPayload & { viewType: 'created' | 'managing' }
  ): Promise<GetTokensViewForUserSuccessResponse<T, string>>;
  public async getTokensViewForUser(
    address: NativeAddress,
    payload: iGetTokensViewForUserPayload & { viewType?: 'collected' }
  ): Promise<GetTokensViewForUserSuccessResponse<T, BalanceDocWithDetails<T>>>;
  public async getTokensViewForUser(
    address: NativeAddress,
    payload: iGetTokensViewForUserPayload
  ): Promise<GetTokensViewForUserSuccessResponse<T>>;
  public async getTokensViewForUser(
    address: NativeAddress,
    payload: iGetTokensViewForUserPayload
  ): Promise<GetTokensViewForUserSuccessResponse<T, any>> {
    try {
      await assertValidApiPayload('iGetTokensViewForUserPayload', payload);

      const response = await this.axios.get<iGetTokensViewForUserSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetTokensByTypeForUserRoute(address)}`,
        {
          params: payload
        }
      );
      return new GetTokensViewForUserSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets claim activity by type for a specific user. Specify the viewType to determine what
   * claim activity to retrieve.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/account/:address/activity/claims`
   * - **SDK Function Call**: `await api.getClaimActivityForUser(address, { viewType });`
   *
   * @example
   * ```typescript
   * const res = await api.getClaimActivityForUser("bb1...", { viewType: "public" });
   * console.log(res);
   * ```
   * */
  public async getClaimActivityForUser(
    address: NativeAddress,
    payload: iGetClaimActivityForUserPayload
  ): Promise<GetClaimActivityForUserSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetClaimActivityForUserPayload', payload);

      const response = await this.axios.get<iGetClaimActivityForUserSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetClaimActivityByTypeForUserRoute(address)}`,
        { params: payload }
      );
      return new GetClaimActivityForUserSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets points activity for a specific user.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/account/:address/activity/points`
   * - **SDK Function Call**: `await api.getPointsActivityForUser(address, { ... });`
   *
   * @example
   * ```typescript
   * import type { BitBadgesAPI } from 'bitbadges';
   * declare const BitBadgesApi: BitBadgesAPI<bigint>; // configured client
   * const res = await api.getPointsActivityForUser('bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', { bookmark: '' });
   * console.log(res);
   * ```
   * */
  public async getPointsActivityForUser(
    address: NativeAddress,
    payload: iGetPointsActivityForUserPayload
  ): Promise<GetPointsActivityForUserSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetPointsActivityForUserPayload', payload);

      const response = await this.axios.get<iGetPointsActivityForUserSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetPointsActivityForUserRoute(address)}`,
        { params: payload }
      );
      return new GetPointsActivityForUserSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets owners for a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/owners`
   * - **SDK Function Call**: `await api.getCollectionOwners(collectionId, { bookmark });`
   *
   * @example
   * ```typescript
   * const res = await api.getCollectionOwners("123", { bookmark: "123" });
   * console.log(res);
   * ```
   * */
  public async getCollectionOwners(collectionId: CollectionId, payload: iGetCollectionOwnersPayload): Promise<GetCollectionOwnersSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCollectionOwnersPayload', payload);

      const response = await this.axios.get<iGetCollectionOwnersSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionOwnersRoute(collectionId)}`,
        {
          params: payload
        }
      );
      return new GetCollectionOwnersSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId`
   * - **SDK Function Call**: `await api.getCollection(collectionId);`
   *
   * @example
   * ```typescript
   * const res = await api.getCollection("123");
   * console.log(res);
   * ```
   * */
  public async getCollection(collectionId: CollectionId, payload?: iGetCollectionPayload): Promise<GetCollectionSuccessResponse<T>> {
    try {
      const response = await this.axios.get<iGetCollectionSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionRoute(collectionId)}`,
        { params: payload }
      );
      return new GetCollectionSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets current metadata for a specific token in a collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/:tokenId/metadata`
   * - **SDK Function Call**: `await api.getTokenMetadata(collectionId, tokenId);`
   *
   * @example
   * ```typescript
   * const res = await api.getTokenMetadata("123", "456");
   * console.log(res);
   * ```
   * */
  public async getTokenMetadata(collectionId: CollectionId, tokenId: NumberType): Promise<GetTokenMetadataSuccessResponse<T>> {
    try {
      const response = await this.axios.get<iGetTokenMetadataSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetTokenMetadataRoute(collectionId, tokenId)}`
      );
      return new GetTokenMetadataSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets transfer activity for a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/activity`
   * - **SDK Function Call**: `await api.getCollectionTransferActivity(collectionId, { bookmark });`
   *
   * @example
   * ```typescript
   * const res = await api.getCollectionTransferActivity("123", { bookmark: "123" });
   * console.log(res);
   * ```
   * */
  public async getCollectionTransferActivity(
    collectionId: CollectionId,
    payload: iGetCollectionTransferActivityPayload
  ): Promise<GetCollectionTransferActivitySuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCollectionTransferActivityPayload', payload);

      const response = await this.axios.get<iGetCollectionTransferActivitySuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionTransferActivityRoute(collectionId)}`,
        {
          params: payload
        }
      );
      return new GetCollectionTransferActivitySuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets challenge trackers for a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/challengeTrackers`
   * - **SDK Function Call**: `await api.getCollectionChallengeTrackers(collectionId, { bookmark });`
   *
   * @example
   * ```typescript
   * const res = await api.getCollectionChallengeTrackers("123", { bookmark: "123" });
   * console.log(res);
   * ```
   * */
  public async getCollectionChallengeTrackers(
    collectionId: CollectionId,
    payload: iGetCollectionChallengeTrackersPayload
  ): Promise<GetCollectionChallengeTrackersSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCollectionChallengeTrackersPayload', payload);

      const response = await this.axios.get<iGetCollectionChallengeTrackersSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionChallengeTrackersRoute(collectionId)}`,
        {
          params: payload
        }
      );
      return new GetCollectionChallengeTrackersSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets amount trackers for a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/amountTrackers`
   * - **SDK Function Call**: `await api.getCollectionAmountTrackers(collectionId, { bookmark });`
   *
   * @example
   * ```typescript
   * const res = await api.getCollectionAmountTrackers("123", { bookmark: "123" });
   * console.log(res);
   * ```
   * */
  public async getCollectionAmountTrackers(
    collectionId: CollectionId,
    payload: iGetCollectionAmountTrackersPayload
  ): Promise<GetCollectionAmountTrackersSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCollectionAmountTrackersPayload', payload);

      const response = await this.axios.get<iGetCollectionAmountTrackersSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionAmountTrackersRoute(collectionId)}`,
        {
          params: payload
        }
      );
      return new GetCollectionAmountTrackersSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets listings for a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/listings`
   * - **SDK Function Call**: `await api.getCollectionListings(collectionId, { bookmark });`
   *
   * @example
   * ```typescript
   * const res = await api.getCollectionListings("123", { bookmark: "123" });
   * console.log(res);
   * ```
   * */
  public async getCollectionListings(
    collectionId: CollectionId,
    payload: iGetCollectionListingsPayload
  ): Promise<GetCollectionListingsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCollectionListingsPayload', payload);

      const response = await this.axios.get<iGetCollectionListingsSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionListingsRoute(collectionId)}`,
        {
          params: payload
        }
      );
      return new GetCollectionListingsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets claims for a specific collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/claims`
   * - **SDK Function Call**: `await api.getCollectionClaims(collectionId);`
   *
   * @example
   * ```typescript
   * const res = await api.getCollectionClaims("123");
   * console.log(res);
   * ```
   * */
  public async getCollectionClaims(collectionId: CollectionId): Promise<GetCollectionClaimsSuccessResponse<T>> {
    try {
      const response = await this.axios.get<iGetCollectionClaimsSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionClaimsRoute(collectionId)}`
      );
      return new GetCollectionClaimsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get a claim by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/claim/:claimId`
   * - **SDK Function Call**: `await api.getClaim(claimId, { ... });`
   *
   * @example
   * ```typescript
   * import type { BitBadgesAPI } from 'bitbadges';
   * declare const BitBadgesApi: BitBadgesAPI<bigint>; // configured client
   * const res = await api.getClaim('claim_demo_01', {});
   * console.log(res);
   * ```
   */
  public async getClaim(claimId: string, payload?: iGetClaimPayload): Promise<GetClaimSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetClaimPayload', payload ?? {});

      const response = await this.axios.get<GetClaimSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetClaimRoute(claimId)}`, {
        params: payload
      });
      return new GetClaimSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get a dynamic data store by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/dynamicStore/:dynamicStoreId`
   * - **SDK Function Call**: `await api.getDynamicDataStore(dynamicStoreId, { ... });`
   *
   * @example
   * ```typescript
   * import type { BitBadgesAPI } from 'bitbadges';
   * declare const BitBadgesApi: BitBadgesAPI<bigint>; // configured client
   * const res = await api.getDynamicDataStore('store_demo_01', {});
   * console.log(res);
   * ```
   */
  public async getDynamicDataStore<Q extends DynamicDataHandlerType>(
    dynamicStoreId: string,
    payload?: iGetDynamicDataStorePayload
  ): Promise<GetDynamicDataStoreSuccessResponse<Q, T>> {
    try {
      await assertValidApiPayload('iGetDynamicDataStorePayload', payload ?? {});

      const response = await this.axios.get<GetDynamicDataStoreSuccessResponse<Q, T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDynamicDataStoreRoute(dynamicStoreId)}`,
        { params: payload }
      );
      return new GetDynamicDataStoreSuccessResponse<Q, T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get a dynamic data store value by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/dynamicStore/:dynamicStoreId/value`
   * - **SDK Function Call**: `await api.getDynamicDataStoreValue(dynamicStoreId, { ... });`
   */
  public async getDynamicDataStoreValue(
    dynamicStoreId: string,
    payload?: iGetDynamicDataStoreValuePayload
  ): Promise<GetDynamicDataStoreValueSuccessResponse> {
    try {
      await assertValidApiPayload('iGetDynamicDataStoreValuePayload', payload ?? {});

      const response = await this.axios.get<GetDynamicDataStoreValueSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDynamicDataStoreValueRoute(dynamicStoreId)}`,
        { params: payload }
      );
      return new GetDynamicDataStoreValueSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get a dynamic data store values paginated by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/dynamicStore/:dynamicStoreId/values`
   * - **SDK Function Call**: `await api.getDynamicDataStoreValuesPaginated(dynamicStoreId, { ... });`
   */
  public async getDynamicDataStoreValuesPaginated<Q extends DynamicDataHandlerType>(
    dynamicStoreId: string,
    payload?: iGetDynamicDataStoreValuesPaginatedPayload
  ): Promise<GetDynamicDataStoreValuesPaginatedSuccessResponse<Q, T>> {
    try {
      await assertValidApiPayload('iGetDynamicDataStoreValuesPaginatedPayload', payload ?? {});

      const response = await this.axios.get<GetDynamicDataStoreValuesPaginatedSuccessResponse<Q, T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDynamicDataStoreValuesPaginatedRoute(dynamicStoreId)}`,
        { params: payload }
      );
      return new GetDynamicDataStoreValuesPaginatedSuccessResponse<Q, T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get plugin by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/plugin/:pluginId`
   * - **SDK Function Call**: `await api.getPlugin(pluginId, { ... });`
   *
   * @example
   * ```typescript
   * import type { BitBadgesAPI } from 'bitbadges';
   * declare const BitBadgesApi: BitBadgesAPI<bigint>; // configured client
   * const res = await api.getPlugin('must-own-badges', {});
   * console.log(res);
   * ```
   */
  public async getPlugin(pluginId: string, payload?: iGetPluginPayload): Promise<GetPluginSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetPluginPayload', payload ?? {});

      const response = await this.axios.get<GetPluginSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetPluginRoute(pluginId)}`, {
        params: payload
      });
      return new GetPluginSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get utility page by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/utilityPage/:utilityPageId`
   * - **SDK Function Call**: `await api.getUtilityPage(utilityPageId, { ... });`
   *
   * @example
   */
  public async getUtilityPage(utilityPageId: string, payload?: iGetUtilityPagePayload): Promise<GetUtilityPageSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetUtilityPagePayload', payload ?? {});

      const response = await this.axios.get<GetUtilityPageSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetUtilityPageRoute(utilityPageId)}`,
        { params: payload }
      );
      return new GetUtilityPageSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get developer app by ID.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/developerApp/:developerAppId`
   * - **SDK Function Call**: `await api.getDeveloperApp(developerAppId, { ... });`
   *
   * @example
   * ```typescript
   * import type { BitBadgesAPI } from 'bitbadges';
   * declare const BitBadgesApi: BitBadgesAPI<bigint>; // configured client
   * const res = await api.getDeveloperApp('app_demo_01', {});
   * console.log(res);
   * ```
   */
  public async getDeveloperApp(developerAppId: string, payload?: iGetDeveloperAppPayload): Promise<GetDeveloperAppSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetDeveloperAppPayload', payload ?? {});

      const response = await this.axios.get<GetDeveloperAppSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDeveloperAppRoute(developerAppId)}`,
        { params: payload }
      );
      return new GetDeveloperAppSuccessResponse<T>(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get all developer apps for a user.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/plugins/fetch`
   * - **SDK Function Call**: `await api.getPlugins(payload);`
   */
  public async getPlugins(payload: iGetPluginsPayload): Promise<GetPluginsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetPluginsPayload', payload ?? {});

      const response = await this.axios.post<GetPluginsSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetPluginsRoute()}`, payload);
      return new GetPluginsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * A generic route for verifying asset ownership requirements. Asset requirements support AND / OR / NOT logic.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/verifyOwnershipRequirements`
   * - **SDK Function Call**: `await api.verifyOwnershipRequirements(payload);`
   */
  public async verifyOwnershipRequirements(payload: iGenericVerifyAssetsPayload): Promise<GenericVerifyAssetsSuccessResponse> {
    try {
      await assertValidApiPayload('iGenericVerifyAssetsPayload', payload ?? {});

      const response = await this.axios.post<iGenericVerifyAssetsSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GenericVerifyAssetsRoute()}`,
        payload
      );
      return new GenericVerifyAssetsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates an developer app.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/developerApps`
   * - **SDK Function Call**: `await api.createDeveloperApp(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async createDeveloperApp(payload: iCreateDeveloperAppPayload): Promise<CreateDeveloperAppSuccessResponse> {
    try {
      await assertValidApiPayload('iCreateDeveloperAppPayload', payload ?? {});

      const response = await this.axios.post<CreateDeveloperAppSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDDeveloperAppRoute()}`,
        payload
      );
      return new CreateDeveloperAppSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes an developer app.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/developerApps`
   * - **SDK Function Call**: `await api.deleteDeveloperApp(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async deleteDeveloperApp(payload: iDeleteDeveloperAppPayload): Promise<DeleteDeveloperAppSuccessResponse> {
    try {
      await assertValidApiPayload('iDeleteDeveloperAppPayload', payload ?? {});

      const response = await this.axios.delete<DeleteDeveloperAppSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDDeveloperAppRoute()}`,
        { data: payload }
      );
      return new DeleteDeveloperAppSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Update an developer app.
   *
   * @remarks
   * - **API Route**: `PUT /api/v0/developerApps
   * - **SDK Function Call**: `await api.updateUserDeveloperApps(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async updateDeveloperApp(payload: iUpdateDeveloperAppPayload): Promise<UpdateDeveloperAppSuccessResponse> {
    try {
      await assertValidApiPayload('iUpdateDeveloperAppPayload', payload ?? {});

      const response = await this.axios.put<UpdateDeveloperAppSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDDeveloperAppRoute()}`,
        payload
      );
      return new UpdateDeveloperAppSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates a dynamic data bin.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/dynamicStores`
   * - **SDK Function Call**: `await api.createDynamicDataStore(payload);`
   */
  public async createDynamicDataStore<Q extends DynamicDataHandlerType, NumberType>(
    payload: iCreateDynamicDataStorePayload
  ): Promise<CreateDynamicDataStoreSuccessResponse<Q, T>> {
    try {
      await assertValidApiPayload('iCreateDynamicDataStorePayload', payload ?? {});

      const response = await this.axios.post<iCreateDynamicDataStoreSuccessResponse<Q, string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDDynamicDataStoreRoute()}`,
        payload
      );
      return new CreateDynamicDataStoreSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Updates a dynamic data bin.
   *
   * @remarks
   * - **API Route**: `PUT /api/v0/dynamicStores`
   * - **SDK Function Call**: `await api.updateDynamicDataStore(payload);`
   */
  public async updateDynamicDataStore<Q extends DynamicDataHandlerType, T extends NumberType>(
    payload: iUpdateDynamicDataStorePayload
  ): Promise<UpdateDynamicDataStoreSuccessResponse<Q, T>> {
    try {
      await assertValidApiPayload('iUpdateDynamicDataStorePayload', payload ?? {});

      const response = await this.axios.put<iUpdateDynamicDataStoreSuccessResponse<Q, T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDDynamicDataStoreRoute()}`,
        payload
      );
      return new UpdateDynamicDataStoreSuccessResponse<Q, T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes a dynamic data bin.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/dynamicStores`
   * - **SDK Function Call**: `await api.deleteDynamicDataStore(payload);`
   */
  public async deleteDynamicDataStore(payload: iDeleteDynamicDataStorePayload): Promise<DeleteDynamicDataStoreSuccessResponse> {
    try {
      await assertValidApiPayload('iDeleteDynamicDataStorePayload', payload ?? {});

      const response = await this.axios.delete<DeleteDynamicDataStoreSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDDynamicDataStoreRoute()}`,
        { data: payload }
      );
      return new DeleteDynamicDataStoreSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get all developer apps for a user.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/developerApps`
   * - **SDK Function Call**: `await api.getDeveloperApp(payload);`
   */
  public async getDeveloperApps(payload: iGetDeveloperAppsPayload): Promise<GetDeveloperAppsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetDeveloperAppsPayload', payload ?? {});

      const response = await this.axios.post<GetDeveloperAppsSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetDeveloperAppsRoute()}`,
        payload
      );
      return new GetDeveloperAppsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Searches for developer apps.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/developerApps/search`
   * - **SDK Function Call**: `await api.searchDeveloperApps(payload);`
   */
  public async searchDeveloperApps(payload: iSearchDeveloperAppsPayload): Promise<SearchDeveloperAppsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iSearchDeveloperAppsPayload', payload ?? {});

      const response = await this.axios.get<SearchDeveloperAppsSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.SearchDeveloperAppsRoute()}`,
        { params: payload }
      );
      return new SearchDeveloperAppsSuccessResponse<T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets a specific amount tracker by ID for a collection
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/{collectionId}/amountTracker`
   * - **SDK Function Call**: `await api.getCollectionAmountTrackerById(...);`
   */
  public async getCollectionAmountTrackerById<T extends NumberType>(
    trackerDetails: iAmountTrackerIdDetails<T>
  ): Promise<GetCollectionAmountTrackerByIdSuccessResponse<T>> {
    try {
      const { collectionId, ...query } = trackerDetails;
      const response = await this.axios.get<iGetCollectionAmountTrackerByIdSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionAmountTrackerByIdRoute(collectionId)}`,
        { params: query }
      );
      return new GetCollectionAmountTrackerByIdSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets a specific challenge tracker by ID for a collection
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/{collectionId}/challengeTracker`
   * - **SDK Function Call**: `await api.getCollectionChallengeTrackerById(...);`
   */
  public async getCollectionChallengeTrackerById<T extends NumberType>(
    trackerDetails: iChallengeTrackerIdDetails<T>
  ): Promise<GetCollectionChallengeTrackerByIdSuccessResponse<T>> {
    try {
      const { collectionId, ...query } = trackerDetails;
      const response = await this.axios.get<iGetCollectionChallengeTrackerByIdSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionChallengeTrackerByIdRoute(collectionId)}`,
        { params: query }
      );
      return new GetCollectionChallengeTrackerByIdSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get Swap Activities
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swapActivities`
   * - **SDK Function Call**: `await api.getSwapActivities({ bookmark: '', limit: 25 });`
   *
   * @example
   * ```typescript
   * const res = await api.getSwapActivities({ bookmark: '', limit: 25 });
   * console.log(res);
   * ```
   */
  public async getSwapActivities(payload?: iGetSwapActivitiesPayload): Promise<GetSwapActivitiesSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetSwapActivitiesPayload', payload ?? {});

      const response = await this.axios.get<iGetSwapActivitiesSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSwapActivitiesRoute()}`,
        { params: payload }
      );
      return new GetSwapActivitiesSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get consolidated cross-chain assets (Skip:Go + CoinsRegistry + verified BitBadges asset metadata).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swap/assets`
   * - **SDK Function Call**: `await api.getSwapAssets({ includeSvm: false, includeCw20: false });`
   * - The indexer merges Skip:Go assets with BB-side CoinsRegistry entries and verified AssetInfoDoc rows for the BitBadges chain. Non-BitBadges chains pass through Skip unmodified.
   * - Each asset carries a `source` (`'skip' | 'coinregistry' | 'verified' | 'native'`) and an optional `isWrapped` flag for verified `badgeslp:/badges:` wrapped denoms.
   */
  public async getSwapAssets(payload?: iGetSwapAssetsPayload): Promise<GetSwapAssetsSuccessResponse> {
    try {
      await assertValidApiPayload('iGetSwapAssetsPayload', payload ?? {});

      const response = await this.axios.get<iGetSwapAssetsSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSwapAssetsRoute()}`,
        { params: payload }
      );
      return new GetSwapAssetsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get cross-chain chain registry (Skip:Go chains filtered to BitBadges-allowed chains).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swap/chains`
   * - **SDK Function Call**: `await api.getSwapChains({ includeSvm: false, onlyTestnets: false });`
   * - Same behavior as the legacy `/skip/chains` endpoint; no merge layer (chains are Skip's domain).
   */
  public async getSwapChains(payload?: iGetSwapChainsPayload): Promise<GetSwapChainsSuccessResponse> {
    try {
      await assertValidApiPayload('iGetSwapChainsPayload', payload ?? {});

      const response = await this.axios.get<iGetSwapChainsSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSwapChainsRoute()}`,
        { params: payload }
      );
      return new GetSwapChainsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get consolidated cross-chain balances for one or more (chain, address) pairs.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/swap/balances`
   * - **SDK Function Call**: `await api.getSwapBalances({ chains: { 'bitbadges-1': ['bb1...'] } });`
   * - For BitBadges chains, the indexer merges Skip-returned balances with on-chain bank balances for CoinsRegistry denoms Skip didn't report and computed wrappable amounts for verified `badgeslp:/badges:` denoms. Each balance row may carry `decimals`, `symbol`, and a `source` tag.
   */
  public async getSwapBalances(payload: iGetSwapBalancesPayload): Promise<GetSwapBalancesSuccessResponse> {
    try {
      await assertValidApiPayload('iGetSwapBalancesPayload', payload);

      const response = await this.axios.post<iGetSwapBalancesSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSwapBalancesRoute()}`,
        payload
      );
      return new GetSwapBalancesSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Estimate a swap from a token-in denom to a token-out denom across one or more chains.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/swap/estimate`
   * - **SDK Function Call**: `await api.estimateSwap({ tokenIn: '1000000ubadge', tokenOutDenom: 'ibc/E1116484B327AEE59CDC3DA73D319834781A13DB2A7DFC1F38A30CD45ABF58B8', chainIdsToAddresses: { 'bitbadges-1': 'bb1...' }, slippageTolerancePercent: 1 });`
   * - Honors a `--local-only` flag to restrict the route to BitBadges native pools (no Skip:Go rerouting).
   */
  public async estimateSwap(payload: iEstimateSwapPayload): Promise<iEstimateSwapSuccessResponse> {
    try {
      await assertValidApiPayload('iEstimateSwapPayload', payload);

      const response = await this.axios.post<iEstimateSwapSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.EstimateSwapRoute()}`,
        payload
      );
      return response.data;
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * @deprecated Use `estimateSwap` instead. Pass-through shim kept so the
   * documented legacy `POST /api/v0/swaps/estimate` route (which the indexer
   * still serves as a deprecation alias) stays callable from generated SDK
   * clients. New code should call `estimateSwap`.
   */
  public async estimateSwapLegacy(payload: iEstimateSwapPayload): Promise<iEstimateSwapSuccessResponse> {
    if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'development') {
      console.warn('[deprecated] BitBadgesApi.estimateSwapLegacy — use estimateSwap which targets /api/v0/swap/estimate');
    }
    return this.estimateSwap(payload);
  }

  /**
   * Register a broadcast tx with the cross-chain tracker.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/swap/track`
   * - **SDK Function Call**: `await api.trackSwap({ txHash, chainId, tokenIn: '1000ubadge' });`
   * - When called by an authenticated user, the indexer writes a tracking doc keyed by `${txHash}-${chainId}` so subsequent `getSwapStatus` calls can short-circuit.
   */
  public async trackSwap(payload: iTrackSwapPayload): Promise<TrackSwapSuccessResponse> {
    try {
      await assertValidApiPayload('iTrackSwapPayload', payload);

      const response = await this.axios.post<iTrackSwapSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.TrackSwapRoute()}`,
        payload
      );
      return new TrackSwapSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get the status of a tracked swap transaction.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swap/status`
   * - **SDK Function Call**: `await api.getSwapStatus({ txHash, chainId });`
   * - The indexer enriches the upstream response with a `swapEventInfo` field derived from BitBadges on-chain swap events when the final destination is BitBadges.
   */
  public async getSwapStatus(payload: iGetSwapStatusPayload): Promise<GetSwapStatusSuccessResponse> {
    try {
      await assertValidApiPayload('iGetSwapStatusPayload', payload);

      const response = await this.axios.get<iGetSwapStatusSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSwapStatusRoute()}`,
        { params: payload }
      );
      return new GetSwapStatusSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Warn once per legacy /skip/* SDK method, in dev-mode environments only.
   * Browser dev = localhost; Node dev = NODE_ENV === 'development'.
   * Idempotent — uses a private set to dedupe.
   */
  private warnLegacySkipMethod(oldName: string, newName: string): void {
    const isBrowserDev = typeof window !== 'undefined' && typeof window.location !== 'undefined' && window.location.hostname === 'localhost';
    const isNodeDev = typeof process !== 'undefined' && typeof process.env !== 'undefined' && process.env.NODE_ENV === 'development';
    if (!isBrowserDev && !isNodeDev) return;
    if (BitBadgesAPI.warnedLegacySkipMethods.has(oldName)) return;
    BitBadgesAPI.warnedLegacySkipMethods.add(oldName);
    console.warn(`[bitbadgesjs] BitBadgesAPI.${oldName}() is deprecated — use BitBadgesAPI.${newName}() instead.`);
  }

  /**
   * @deprecated Use `getSwapAssets` instead. This is a thin wrapper that forwards to the consolidated `/swap/assets` endpoint.
   *
   * Get Skip:Go cross-chain assets (filtered to BitBadges-allowed chains).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swap/assets` (was `/api/v0/skip/assets`)
   */
  public async getSkipAssets(payload?: iGetSkipAssetsPayload): Promise<GetSkipAssetsSuccessResponse> {
    this.warnLegacySkipMethod('getSkipAssets', 'getSwapAssets');
    const swapResponse = await this.getSwapAssets(payload as iGetSwapAssetsPayload | undefined);
    // The new response shape is a strict superset (adds source/isWrapped per asset).
    // Construct the legacy class with the same data so callers get the legacy class type.
    return new GetSkipAssetsSuccessResponse({ chain_to_assets_map: swapResponse.chain_to_assets_map as Record<string, unknown> });
  }

  /**
   * @deprecated Use `getSwapChains` instead. This is a thin wrapper that forwards to the consolidated `/swap/chains` endpoint.
   *
   * Get Skip:Go cross-chain chain registry (filtered to BitBadges-allowed chains).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swap/chains` (was `/api/v0/skip/chains`)
   */
  public async getSkipChains(payload?: iGetSkipChainsPayload): Promise<GetSkipChainsSuccessResponse> {
    this.warnLegacySkipMethod('getSkipChains', 'getSwapChains');
    const swapResponse = await this.getSwapChains(payload as iGetSwapChainsPayload | undefined);
    return new GetSkipChainsSuccessResponse({ chains: swapResponse.chains });
  }

  /**
   * @deprecated Use `getSwapBalances` instead. This is a thin wrapper that forwards to the consolidated `/swap/balances` endpoint.
   *
   * Get Skip:Go balances for one or more (chain, address) pairs.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/swap/balances` (was `/api/v0/skip/balances`)
   */
  public async getSkipBalances(payload: iGetSkipBalancesPayload): Promise<GetSkipBalancesSuccessResponse> {
    this.warnLegacySkipMethod('getSkipBalances', 'getSwapBalances');
    const swapResponse = await this.getSwapBalances(payload as iGetSwapBalancesPayload);
    // GetSkipBalancesSuccessResponse uses an index signature; copy properties through.
    return new GetSkipBalancesSuccessResponse({ ...swapResponse } as iGetSkipBalancesSuccessResponse);
  }

  /**
   * @deprecated Use `trackSwap` instead. This is a thin wrapper that forwards to the consolidated `/swap/track` endpoint.
   *
   * Register a broadcast tx with cross-chain tracking.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/swap/track` (was `/api/v0/skip/v2/tx/track`)
   */
  public async trackSkipTx(payload: iTrackSkipTxPayload): Promise<TrackSkipTxSuccessResponse> {
    this.warnLegacySkipMethod('trackSkipTx', 'trackSwap');
    const swapResponse = await this.trackSwap(payload as iTrackSwapPayload);
    return new TrackSkipTxSuccessResponse({ ...swapResponse } as iTrackSkipTxSuccessResponse);
  }

  /**
   * @deprecated Use `getSwapStatus` instead. This is a thin wrapper that forwards to the consolidated `/swap/status` endpoint.
   *
   * Get the status of a tracked Skip:Go transaction.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/swap/status` (was `/api/v0/skip/v2/tx/status`)
   */
  public async getSkipTxStatus(payload: iGetSkipTxStatusPayload): Promise<GetSkipTxStatusSuccessResponse> {
    this.warnLegacySkipMethod('getSkipTxStatus', 'getSwapStatus');
    const swapResponse = await this.getSwapStatus(payload as iGetSwapStatusPayload);
    return new GetSkipTxStatusSuccessResponse({ ...swapResponse } as iGetSkipTxStatusSuccessResponse);
  }

  /**
   * Get exchange-approval "intents" — either the global browse list (no address)
   * or a specific user's intents (pass an address; combine with `includeAll: true`
   * to include used/expired/inactive ones).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/intents` (no address) or `GET /api/v0/intents/:address`
   * - **SDK Function Call**: `await api.getIntents('bb1...', { includeAll: true });`
   */
  public async getIntents(address?: NativeAddress, payload?: iGetIntentsPayload): Promise<GetIntentsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetIntentsPayload', payload ?? {});

      const response = await this.axios.get<iGetIntentsSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetIntentsRoute(address)}`,
        { params: payload }
      );
      return new GetIntentsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Filter approval items for a collection by a Mongo-style query, returning the
   * matching approvers' balance docs. Pass `'any'` as `collectionId` to search across
   * all collections.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/filterApprovals`
   * - **SDK Function Call**: `await api.filterCollectionApprovals('1', { query: { approvalType: 'intent', isActive: true }, sortBy: { _id: -1 } });`
   */
  public async filterCollectionApprovals(
    collectionId: CollectionId,
    payload: iFilterCollectionApprovalsPayload
  ): Promise<FilterCollectionApprovalsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iFilterCollectionApprovalsPayload', payload);

      const response = await this.axios.post<iFilterCollectionApprovalsSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.FilterCollectionApprovalsRoute(collectionId)}`,
        payload
      );
      return new FilterCollectionApprovalsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get On-Chain Dynamic Store by ID
   *
   * @remarks
   * - **API Route**: `GET /api/v0/onChainDynamicStore/:storeId`
   * - **SDK Function Call**: `await api.getOnChainDynamicStore(storeId);`
   *
   * @example
   * ```typescript
   * const res = await api.getOnChainDynamicStore(storeId);
   * console.log(res);
   * ```
   */
  public async getOnChainDynamicStore(storeId: string): Promise<GetOnChainDynamicStoreSuccessResponse<T>> {
    try {
      const response = await this.axios.get<iGetOnChainDynamicStoreSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetOnChainDynamicStoreRoute(storeId)}`
      );
      return new GetOnChainDynamicStoreSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get On-Chain Dynamic Stores by Creator
   *
   * @remarks
   * - **API Route**: `GET /api/v0/onChainDynamicStores/by-creator/:address`
   * - **SDK Function Call**: `await api.getOnChainDynamicStoresByCreator(address);`
   *
   * @example
   * ```typescript
   * const res = await api.getOnChainDynamicStoresByCreator(address);
   * console.log(res);
   * ```
   */
  public async getOnChainDynamicStoresByCreator(address: NativeAddress): Promise<GetOnChainDynamicStoresByCreatorSuccessResponse<T>> {
    try {
      const response = await this.axios.get<iGetOnChainDynamicStoresByCreatorSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetOnChainDynamicStoresByCreatorRoute(address)}`
      );
      return new GetOnChainDynamicStoresByCreatorSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get On-Chain Dynamic Store Value
   *
   * @remarks
   * - **API Route**: `GET /api/v0/onChainDynamicStore/:storeId/value/:address`
   * - **SDK Function Call**: `await api.getOnChainDynamicStoreValue(storeId, address);`
   *
   * @example
   * ```typescript
   * const res = await api.getOnChainDynamicStoreValue(storeId, address);
   * console.log(res);
   * ```
   */
  public async getOnChainDynamicStoreValue(storeId: string, address: NativeAddress): Promise<GetOnChainDynamicStoreValueSuccessResponse<T>> {
    try {
      const response = await this.axios.get<iGetOnChainDynamicStoreValueSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetOnChainDynamicStoreValueRoute(storeId, address)}`
      );
      return new GetOnChainDynamicStoreValueSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get On-Chain Dynamic Store Values (Paginated)
   *
   * @remarks
   * - **API Route**: `GET /api/v0/onChainDynamicStore/:storeId/values`
   * - **SDK Function Call**: `await api.getOnChainDynamicStoreValuesPaginated(storeId, { bookmark: '', limit: 25 });`
   *
   * @example
   * ```typescript
   * const res = await api.getOnChainDynamicStoreValuesPaginated(storeId, {
   *   bookmark: '',
   *   limit: 25
   * });
   * console.log(res);
   * ```
   */
  public async getOnChainDynamicStoreValuesPaginated(
    storeId: string,
    payload?: iGetOnChainDynamicStoreValuesPaginatedPayload
  ): Promise<GetOnChainDynamicStoreValuesPaginatedSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetOnChainDynamicStoreValuesPaginatedPayload', payload ?? {});

      const response = await this.axios.get<iGetOnChainDynamicStoreValuesPaginatedSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetOnChainDynamicStoreValuesPaginatedRoute(storeId)}`,
        { params: payload }
      );
      return new GetOnChainDynamicStoreValuesPaginatedSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }
}

export class BitBadgesAdminAPI<T extends NumberType = bigint> extends BitBadgesAPI<T> {
  constructor(apiDetails: iBitBadgesApi<T> = {}) {
    super(apiDetails);
  }

  /**
   * Updates the user's seen activity.
   */
  public async updateUserSeenActivity() {
    return await this.updateAccountInfo({ seenActivity: Date.now() }); //Authenticated route so no need to pass in address
  }

  /**
   * Gets all active authorizations for a user.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/oauth/authorizations`
   * - **SDK Function Call**: `await api.getActiveAuthorizations(payload);`
   * - **Authentication**: Must be signed in.
   *
   * @example
   * ```typescript
   * const res = await api.getActiveAuthorizations(payload);
   * console.log(res);
   * ```
   */
  public async getActiveAuthorizations(payload?: iGetActiveAuthorizationsPayload): Promise<GetActiveAuthorizationsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetActiveAuthorizationsPayload', payload ?? {});

      const response = await this.axios.get<GetActiveAuthorizationsSuccessResponse<T>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetActiveAuthorizationsRoute()}`,
        { params: payload }
      );
      return new GetActiveAuthorizationsSuccessResponse<T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates a plugin.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/plugins`
   * - **SDK Function Call**: `await api.createPlugin(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async createPlugin(payload: iCreatePluginPayload): Promise<CreatePluginSuccessResponse> {
    try {
      await assertValidApiPayload('iCreatePluginPayload', payload ?? {});

      const response = await this.axios.post<CreatePluginSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDPluginRoute()}`, payload);
      return new CreatePluginSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Updates a plugin.
   *
   * @remarks
   * - **API Route**: `PUT /api/v0/plugins`
   * - **SDK Function Call**: `await api.updatePlugin(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async updatePlugin(payload: iUpdatePluginPayload): Promise<UpdatePluginSuccessResponse> {
    try {
      await assertValidApiPayload('iUpdatePluginPayload', payload ?? {});

      const response = await this.axios.put<UpdatePluginSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDPluginRoute()}`, payload);
      return new UpdatePluginSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes a plugin.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/plugins`
   * - **SDK Function Call**: `await api.deletePlugin(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async deletePlugin(payload: iDeletePluginPayload): Promise<DeletePluginSuccessResponse> {
    try {
      await assertValidApiPayload('iDeletePluginPayload', payload ?? {});

      const response = await this.axios.delete<DeletePluginSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDPluginRoute()}`, {
        data: payload
      });
      return new DeletePluginSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Searches for plugins.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/plugins/search`
   * - **SDK Function Call**: `await api.searchPlugins(payload);`
   */
  public async searchPlugins(payload: iSearchPluginsPayload): Promise<SearchPluginsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iSearchPluginsPayload', payload ?? {});

      const response = await this.axios.get<SearchPluginsSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.SearchPluginsRoute()}`, {
        params: payload
      });
      return new SearchPluginsSuccessResponse<T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Fetches all plugins created/managed by a specific address.
   * If authenticated as the creator, sensitive data (pluginSecret) is included.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/plugins/creator`
   * - **SDK Function Call**: `await api.getCreatorPlugins(payload);`
   */
  public async getCreatorPlugins(payload: iGetCreatorPluginsPayload): Promise<GetPluginsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCreatorPluginsPayload', payload ?? {});

      const response = await this.axios.get<GetPluginsSuccessResponse<T>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetCreatorPluginsRoute()}`, {
        params: payload
      });
      return new GetPluginsSuccessResponse<T>(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Fetches arbitrary metadata directly from IPFS. This is useful for fetching metadata that is not stored on-chain.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/metadata`
   * - **SDK Function Call**: `await api.fetchMetadataDirectly(payload);`
   * - **CORS**: Restricted to only BitBadges official site.
   */
  public async fetchMetadataDirectly(payload: iFetchMetadataDirectlyPayload): Promise<FetchMetadataDirectlySuccessResponse<T>> {
    try {
      await assertValidApiPayload('iFetchMetadataDirectlyPayload', payload ?? {});

      const response = await this.axios.post<iFetchMetadataDirectlySuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.FetchMetadataDirectlyRoute()}`,
        payload
      );
      return new FetchMetadataDirectlySuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the tokens from the faucet. This will only work on betanet.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/faucet`
   * - **SDK Function Call**: `await api.getTokensFromFaucet(payload);`
   * - **Authentication**: Must be signed in.
   */
  public async getTokensFromFaucet(payload?: iGetTokensFromFaucetPayload): Promise<GetTokensFromFaucetSuccessResponse> {
    try {
      await assertValidApiPayload('iGetTokensFromFaucetPayload', payload ?? {});

      const response = await this.axios.post<iGetTokensFromFaucetSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetTokensFromFaucetRoute()}`,
        payload
      );
      return new GetTokensFromFaucetSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Adds metadata to IPFS.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/addToIpfs`
   * - **SDK Function Call**: `await api.addToIpfs(payload);`
   * - **CORS**: Restricted to only BitBadges official site. Otherwise, you will need to self-host.
   *
   * @example
   * ```typescript
   * const res = await api.addToIpfs(payload);
   * console.log(res);
   * ```
   */
  public async addToIpfs(payload: iAddToIpfsPayload): Promise<AddToIpfsSuccessResponse> {
    try {
      await assertValidApiPayload('iAddToIpfsPayload', payload ?? {});

      const response = await this.axios.post<iAddToIpfsSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.AddToIpfsRoute()}`, payload);
      return new AddToIpfsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Adds approval details to off-chain storage.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/addApprovalDetailsToOffChainStorage`
   * - **SDK Function Call**: `await api.addApprovalDetailsToOffChainStorage(payload);`
   * - **CORS**: Restricted to only BitBadges official site. Otherwise, you will need to self-host.
   *
   * @example
   * ```typescript
   * const res = await api.addApprovalDetailsToOffChainStorage(payload);
   * console.log(res);
   * ```
   */
  public async addApprovalDetailsToOffChainStorage(
    payload: iAddApprovalDetailsToOffChainStoragePayload
  ): Promise<AddApprovalDetailsToOffChainStorageSuccessResponse> {
    try {
      await assertValidApiPayload('iAddApprovalDetailsToOffChainStoragePayload', payload ?? {});

      const response = await this.axios.post<iAddApprovalDetailsToOffChainStorageSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.AddApprovalDetailsToOffChainStorageRoute()}`,
        payload
      );
      return new AddApprovalDetailsToOffChainStorageSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the API keys.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/apiKeys/fetch`
   * - **SDK Function Call**: `await api.getApiKeys();`
   */
  public async getApiKeys(payload: iGetApiKeysPayload): Promise<GetApiKeysSuccessResponse> {
    try {
      const response = await this.axios.post<GetApiKeysSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetApiKeysRoute()}`, payload);
      return new GetApiKeysSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Creates an API key.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/apiKeys`
   * - **SDK Function Call**: `await api.createApiKey(payload);`
   */
  public async createApiKey(payload: iCreateApiKeyPayload): Promise<CreateApiKeySuccessResponse> {
    try {
      const response = await this.axios.post<CreateApiKeySuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDApiKeysRoute()}`, payload);
      return new CreateApiKeySuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Rotates an API key.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/apiKeys/rotate`
   * - **SDK Function Call**: `await api.rotateApiKey(payload);`
   */
  public async rotateApiKey(payload: iRotateApiKeyPayload): Promise<RotateApiKeySuccessResponse> {
    try {
      const response = await this.axios.post<RotateApiKeySuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.RotateApiKeyRoute()}`, payload);
      return new RotateApiKeySuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Deletes an API key.
   *
   * @remarks
   * - **API Route**: `DELETE /api/v0/apiKeys`
   * - **SDK Function Call**: `await api.deleteApiKey(payload);`
   */
  public async deleteApiKey(payload: iDeleteApiKeyPayload): Promise<DeleteApiKeySuccessResponse> {
    try {
      const response = await this.axios.delete<DeleteApiKeySuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.CRUDApiKeysRoute()}`, {
        data: payload
      });
      return new DeleteApiKeySuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  public async getPluginErrors(payload: iGetPluginErrorsPayload): Promise<GetPluginErrorsSuccessResponse> {
    try {
      await assertValidApiPayload('iGetPluginErrorsPayload', payload ?? {});

      const response = await this.axios.get<GetPluginErrorsSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetPluginErrorsRoute()}`, {
        params: payload
      });
      return new GetPluginErrorsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  public async scheduleTokenRefresh(payload: iScheduleTokenRefreshPayload): Promise<ScheduleTokenRefreshSuccessResponse> {
    try {
      const response = await this.axios.post<ScheduleTokenRefreshSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.ScheduleTokenRefreshRoute()}`,
        payload
      );
      return new ScheduleTokenRefreshSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the sign in challenge to be signed for authentication. The returned is the message to be signed by the user.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/auth/getChallenge`
   * - **SDK Function Call**: `await api.getSignInChallenge(payload);`
   * - **Tutorial**: See Authentication tutorial on the official docs.
   *
   * @example
   * ```typescript
   * const res = await api.getSignInChallenge(payload);
   * console.log(res);
   * ```
   */
  public async getSignInChallenge(payload: iGetSignInChallengePayload): Promise<GetSignInChallengeSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetSignInChallengePayload', payload ?? {});

      const response = await this.axios.post<iGetSignInChallengeSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetSignInChallengeRoute()}`,
        payload
      );
      return new GetSignInChallengeSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Verifies the user signed challenge and grants them a valid session if everything checks out.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/auth/verify`
   * - **SDK Function Call**: `await api.verifySignIn(payload);`
   * - **Tutorial**: See Authentication tutorial on the official docs.
   *
   * @example
   * ```typescript
   * const res = await api.verifySignIn(payload);
   * console.log(res);
   * ```
   */
  public async verifySignIn(payload: iVerifySignInPayload): Promise<VerifySignInSuccessResponse> {
    try {
      await assertValidApiPayload('iVerifySignInPayload', payload ?? {});

      const response = await this.axios.post<iVerifySignInSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.VerifySignInRoute()}`, payload);
      return new VerifySignInSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Signs the user out.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/auth/logout`
   * - **SDK Function Call**: `await api.signOut(payload);`
   * - **Tutorial**: See Authentication tutorial on the official docs.
   */
  public async signOut(payload?: iSignOutPayload): Promise<SignOutSuccessResponse> {
    try {
      await assertValidApiPayload('iSignOutPayload', payload ?? {});

      const response = await this.axios.post<iSignOutSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.SignOutRoute()}`, payload);
      return new SignOutSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets the filter suggestions based on attributes in a collection.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/filterSuggestions`
   * - **SDK Function Call**: `await api.filterSuggestions(collectionId, payload);`
   */
  public async filterSuggestions(collectionId: CollectionId, payload?: iFilterSuggestionsPayload): Promise<FilterSuggestionsSuccessResponse> {
    try {
      await assertValidApiPayload('iFilterSuggestionsPayload', payload ?? {});

      const response = await this.axios.post<iFilterSuggestionsSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.FilterSuggestionsRoute(collectionId)}`,
        payload
      );
      return new FilterSuggestionsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Gets details for a browse / explore page.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/browse`
   * - **SDK Function Call**: `await api.GetBrowse(payload);`
   */
  public async getBrowse(payload: iGetBrowsePayload): Promise<GetBrowseSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetBrowsePayload', payload ?? {});

      const response = await this.axios.post<iGetBrowseSuccessResponse<string>>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetBrowseRoute()}`, payload);
      return new GetBrowseSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Updates the profile / account information for a user. We will only update the provided fields.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/user/updateAccount`
   * - **SDK Function Call**: `await api.updateAccountInfo(payload);`
   * - **Authentication**: Must be signed in.
   *
   * @example
   * ```typescript
   * const res = await api.updateAccountInfo(payload);
   * console.log(res);
   * ```
   */
  public async updateAccountInfo(payload: iUpdateAccountInfoPayload): Promise<UpdateAccountInfoSuccessResponse> {
    try {
      await assertValidApiPayload('iUpdateAccountInfoPayload', payload ?? {});

      const response = await this.axios.post<iUpdateAccountInfoSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.UpdateAccountInfoRoute()}`,
        payload
      );
      return new UpdateAccountInfoSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * A generic route for verifying SIWBB requests. Used as a helper if implementing on your own.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/siwbbRequest/verify`
   * - **SDK Function Call**: `await api.verifySIWBBRequest(payload);`
   */
  public async verifySIWBBRequest(payload: iGenericBlockinVerifyPayload): Promise<GenericBlockinVerifySuccessResponse> {
    try {
      await assertValidApiPayload('iGenericBlockinVerifyPayload', payload ?? {});

      const response = await this.axios.post<iGenericBlockinVerifySuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GenericVerifyRoute()}`,
        payload
      );
      return new GenericBlockinVerifySuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // DEX / marketplace — per-token + per-collection listings & offers.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Get all open listings for a collection (denom-scoped, lowest-ask first).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/allListings`
   * - **SDK Function Call**: `await api.getAllListings(collectionId, { denom: 'ubadge' });`
   */
  public async getAllListings(collectionId: CollectionId, payload: iGetAllListingsPayload): Promise<GetAllListingsSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetAllListingsPayload', payload);

      const response = await this.axios.get<iGetAllListingsSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetAllListingsRoute(collectionId)}`,
        { params: payload }
      );
      return new GetAllListingsSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get all collection-wide offers (any-token bids on the collection).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/collectionOffers`
   * - **SDK Function Call**: `await api.getCollectionOffers(collectionId, { denom: 'ubadge' });`
   */
  public async getCollectionOffers(
    collectionId: CollectionId,
    payload: iGetCollectionOffersPayload
  ): Promise<GetCollectionOffersSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCollectionOffersPayload', payload);

      const response = await this.axios.get<iGetCollectionOffersSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCollectionOffersRoute(collectionId)}`,
        { params: payload }
      );
      return new GetCollectionOffersSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get the open listings for a specific token within a collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/listings/:tokenId`
   * - **SDK Function Call**: `await api.getListingsForTokenId(collectionId, tokenId, { denom: 'ubadge' });`
   */
  public async getListingsForTokenId(
    collectionId: CollectionId,
    tokenId: NumberType,
    payload: iGetListingsForTokenIdPayload
  ): Promise<GetListingsForTokenIdSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetListingsForTokenIdPayload', payload);

      const response = await this.axios.get<iGetListingsForTokenIdSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetListingsForTokenIdRoute(collectionId, tokenId)}`,
        { params: payload }
      );
      return new GetListingsForTokenIdSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get the open offers (bids) for a specific token within a collection.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/offers/:tokenId`
   * - **SDK Function Call**: `await api.getOffersForTokenId(collectionId, tokenId, { denom: 'ubadge' });`
   */
  public async getOffersForTokenId(
    collectionId: CollectionId,
    tokenId: NumberType,
    payload: iGetOffersForTokenIdPayload
  ): Promise<GetOffersForTokenIdSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetOffersForTokenIdPayload', payload);

      const response = await this.axios.get<iGetOffersForTokenIdSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetOffersForTokenIdRoute(collectionId, tokenId)}`,
        { params: payload }
      );
      return new GetOffersForTokenIdSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get aggregated bid/ask depth for a single (collection, tokenId, denom).
   * Returns an empty orderbook if no doc exists yet for that key.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/orderbook/:tokenId`
   * - **SDK Function Call**: `await api.getOrderbookDepth(collectionId, tokenId, { denom: 'ubadge' });`
   */
  public async getOrderbookDepth(
    collectionId: CollectionId,
    tokenId: NumberType,
    payload: iGetOrderbookDepthPayload
  ): Promise<GetOrderbookDepthSuccessResponse> {
    try {
      await assertValidApiPayload('iGetOrderbookDepthPayload', payload);

      const response = await this.axios.get<iGetOrderbookDepthSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetOrderbookDepthRoute(collectionId, tokenId)}`,
        { params: payload }
      );
      return new GetOrderbookDepthSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get OHLCV candlestick data for a specific (collection, token, denom).
   * Aggregates the last 100 trades into 1-hour buckets.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/candlestick/:tokenId`
   * - **SDK Function Call**: `await api.getCandlestickData(collectionId, tokenId, { denom: 'ubadge' });`
   */
  public async getCandlestickData(
    collectionId: CollectionId,
    tokenId: NumberType,
    payload: iGetCandlestickDataPayload
  ): Promise<GetCandlestickDataSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetCandlestickDataPayload', payload);

      const response = await this.axios.post<iGetCandlestickDataSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetCandlestickDataRoute(collectionId, tokenId)}`,
        payload
      );
      return new GetCandlestickDataSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get price history for a liquidity-pair asset (one entry per timeframe bucket, last 100).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/liquidityPairPriceHistory`
   * - **SDK Function Call**: `await api.getLiquidityPairPriceHistory({ asset: 'ubadge', timeframe: '10m' });`
   */
  public async getLiquidityPairPriceHistory(
    payload: iGetLiquidityPairPriceHistoryPayload
  ): Promise<GetLiquidityPairPriceHistorySuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetLiquidityPairPriceHistoryPayload', payload);

      const response = await this.axios.get<iGetLiquidityPairPriceHistorySuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetLiquidityPairPriceHistoryRoute()}`,
        { params: payload }
      );
      return new GetLiquidityPairPriceHistorySuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Fetch multiple liquidity pools by ID in a single request (max 100).
   *
   * @remarks
   * - **API Route**: `POST /api/v0/pools/batch`
   * - **SDK Function Call**: `await api.getPoolsBatch({ poolIds: ['1','2','3'] });`
   */
  public async getPoolsBatch(payload: iGetPoolsBatchPayload): Promise<GetPoolsBatchSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetPoolsBatchPayload', payload);

      const response = await this.axios.post<iGetPoolsBatchSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetPoolsBatchRoute()}`,
        payload
      );
      return new GetPoolsBatchSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Governance / voting / predictions.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Get a single vote document by proposal ID. Totals are recalculated against
   * the current voter set (filters out voters who were removed).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/vote/:proposalId`
   * - **SDK Function Call**: `await api.getVoteByProposalId(proposalId);`
   */
  public async getVoteByProposalId(
    proposalId: string,
    payload?: iGetVoteByProposalIdPayload
  ): Promise<GetVoteByProposalIdSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetVoteByProposalIdPayload', payload ?? {});

      const response = await this.axios.get<iGetVoteByProposalIdSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetVoteByProposalIdRoute(proposalId)}`
      );
      return new GetVoteByProposalIdSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get all votes scoped to a collection, paginated.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/collection/:collectionId/votes`
   * - **SDK Function Call**: `await api.getVotesByCollection(collectionId, { bookmark });`
   */
  public async getVotesByCollection(
    collectionId: CollectionId,
    payload?: iGetVotesByCollectionPayload
  ): Promise<GetVotesByCollectionSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetVotesByCollectionPayload', payload ?? {});

      const response = await this.axios.get<iGetVotesByCollectionSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetVotesByCollectionRoute(collectionId)}`,
        { params: payload }
      );
      return new GetVotesByCollectionSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get all votes cast by a specific voter address, paginated.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/voter/:voter/votes`
   * - **SDK Function Call**: `await api.getVotesByVoter(voterAddress, { bookmark });`
   */
  public async getVotesByVoter(
    voter: NativeAddress,
    payload?: iGetVotesByVoterPayload
  ): Promise<GetVotesByVoterSuccessResponse<T>> {
    try {
      await assertValidApiPayload('iGetVotesByVoterPayload', payload ?? {});

      const response = await this.axios.get<iGetVotesByVoterSuccessResponse<string>>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetVotesByVoterRoute(voter)}`,
        { params: payload }
      );
      return new GetVotesByVoterSuccessResponse(response.data).convert(this.ConvertFunction);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Browse all active prediction markets (returns up to 50 newest collections
   * tagged with the `Prediction Market` standard).
   *
   * @remarks
   * - **API Route**: `GET /api/v0/predictions`
   * - **SDK Function Call**: `await api.getPredictions();`
   */
  public async getPredictions(payload?: iGetPredictionsPayload): Promise<GetPredictionsSuccessResponse> {
    try {
      await assertValidApiPayload('iGetPredictionsPayload', payload ?? {});

      const response = await this.axios.get<iGetPredictionsSuccessResponse>(`${this.BACKEND_URL}${BitBadgesApiRoutes.GetPredictionsRoute()}`);
      return new GetPredictionsSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get detail (parsed + raw approvals) for a single prediction market.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/predictions/:collectionId`
   * - **SDK Function Call**: `await api.getPredictionDetail(collectionId);`
   */
  public async getPredictionDetail(
    collectionId: CollectionId,
    payload?: iGetPredictionDetailPayload
  ): Promise<GetPredictionDetailSuccessResponse> {
    try {
      await assertValidApiPayload('iGetPredictionDetailPayload', payload ?? {});

      const response = await this.axios.get<iGetPredictionDetailSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetPredictionDetailRoute(collectionId)}`
      );
      return new GetPredictionDetailSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Get price-history for a prediction market's YES/NO tokens.
   *
   * @remarks
   * - **API Route**: `GET /api/v0/predictions/:collectionId/prices`
   * - **SDK Function Call**: `await api.getPredictionPrices(collectionId, { timeframe: '1h' });`
   */
  public async getPredictionPrices(
    collectionId: CollectionId,
    payload?: iGetPredictionPricesPayload
  ): Promise<GetPredictionPricesSuccessResponse> {
    try {
      await assertValidApiPayload('iGetPredictionPricesPayload', payload ?? {});

      const response = await this.axios.get<iGetPredictionPricesSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.GetPredictionPricesRoute(collectionId)}`,
        { params: payload }
      );
      return new GetPredictionPricesSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Trait filtering — pre-existing handlers, typed wrappers added per #0393.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Filter tokens in a collection by tags, attributes, categories, or price range.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/filter`
   * - **SDK Function Call**: `await api.filterTokens(collectionId, { tags: ['rare'] });`
   */
  public async filterTokens(
    collectionId: CollectionId,
    payload: iFilterTokensInCollectionPayload
  ): Promise<FilterTokensInCollectionSuccessResponse<T>> {
    return this.FilterTokensInCollection(collectionId, payload);
  }

  /**
   * Get filter suggestions (tags + attribute values with counts and floor prices)
   * for a collection. Useful for building filter UIs.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/collection/:collectionId/filterSuggestions`
   * - **SDK Function Call**: `await api.getFilterSuggestions(collectionId);`
   */
  public async getFilterSuggestions(
    collectionId: CollectionId,
    payload?: iFilterSuggestionsPayload
  ): Promise<FilterSuggestionsSuccessResponse> {
    return this.filterSuggestions(collectionId, payload);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // EVM broadcast / simulate (BitBadges-EVM specific).
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Broadcast an EVM transaction wrapped in `MsgEthereumTx`. Returns both the
   * EVM keccak hash (`txhash`) and the cosmos-side wrapping hash (`cosmosTxHash`)
   * so consumers can look up the tx in either environment.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/broadcast-evm`
   * - **SDK Function Call**: `await api.broadcastTxEvm({ mode: 'evm', evmTx: { to, data, signer_address } });`
   */
  public async broadcastTxEvm(payload: iBroadcastTxEvmPayload): Promise<BroadcastTxEvmSuccessResponse> {
    try {
      await assertValidApiPayload('iBroadcastTxEvmPayload', payload);

      const response = await this.axios.post<iBroadcastTxEvmSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.BroadcastTxEvmRoute()}`,
        payload
      );
      return new BroadcastTxEvmSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  /**
   * Simulate an EVM transaction (estimate gas + revert-check) via eth_call.
   * Includes special handling for BitBadges precompile addresses.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/simulate-evm`
   * - **SDK Function Call**: `await api.simulateTxEvm({ mode: 'evm', evmTx: { to, data, signer_address } });`
   */
  public async simulateTxEvm(payload: iSimulateTxEvmPayload): Promise<SimulateTxEvmSuccessResponse> {
    try {
      await assertValidApiPayload('iSimulateTxEvmPayload', payload);

      const response = await this.axios.post<iSimulateTxEvmSuccessResponse>(
        `${this.BACKEND_URL}${BitBadgesApiRoutes.SimulateTxEvmRoute()}`,
        payload
      );
      return new SimulateTxEvmSuccessResponse(response.data);
    } catch (error) {
      await this.handleApiError(error);
      return Promise.reject(error);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Developer-app discovery (fetch + search). CRUD already exists above.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Batch-fetch developer apps (paginated). Distinct from `searchDeveloperApps`
   * in that the indexer scopes results to the authenticated user's own apps.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/developerApps/fetch`
   * - **SDK Function Call**: `await api.fetchDeveloperApps({ clientId });`
   */
  public async fetchDeveloperApps(payload: iGetDeveloperAppsPayload): Promise<GetDeveloperAppsSuccessResponse<T>> {
    return this.getDeveloperApps(payload);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // API key management — full CRUD already lives above. Add `fetchApiKeys`
  // as a typed alias for the POST /apiKeys/fetch route to match the
  // documented pattern (`getApiKeys` is the existing wrapper).
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Batch-fetch API keys for the authenticated user. Alias for `getApiKeys`
   * exposed under the `fetch*` naming convention.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/apiKeys/fetch`
   * - **SDK Function Call**: `await api.fetchApiKeys();`
   */
  public async fetchApiKeys(payload?: iGetApiKeysPayload): Promise<GetApiKeysSuccessResponse> {
    return this.getApiKeys(payload ?? {});
  }

  /**
   * Open the global browse / explore page payload. Alias for `getBrowse` exposed
   * under the lowercase name so the operationId in routes.yaml matches.
   *
   * @remarks
   * - **API Route**: `POST /api/v0/browse`
   * - **SDK Function Call**: `await api.browse({ ... });`
   */
  public async browse(payload: iGetBrowsePayload): Promise<GetBrowseSuccessResponse<T>> {
    return this.getBrowse(payload);
  }
}

/**
 * Compatibility alias for `BitBadgesAPI`. Prefer importing `BitBadgesAPI`.
 *
 * @deprecated Use `BitBadgesAPI` instead.
 */
export { BitBadgesAPI as BitBadgesApi };

export default BitBadgesAPI;
