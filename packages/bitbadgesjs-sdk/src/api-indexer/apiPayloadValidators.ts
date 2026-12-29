import type { NumberType } from '@/common/string-numbers.js';
import type { iEstimateSwapPayload } from '@/gamm/indexer.js';
import typia from 'typia';
import type { iFilterSuggestionsPayload } from './requests/collections.js';
import type {
  iAddApprovalDetailsToOffChainStoragePayload,
  iAddToIpfsPayload,
  iBroadcastTxEvmPayload,
  iCheckSignInStatusPayload,
  iCompleteClaimPayload,
  iCreateClaimPayload,
  iCreateDeveloperAppPayload,
  iCreateDynamicDataStorePayload,
  iCreatePluginPayload,
  iCreateSIWBBRequestPayload,
  iDeleteClaimPayload,
  iDeleteDeveloperAppPayload,
  iDeleteDynamicDataStorePayload,
  iDeletePluginPayload,
  iDeleteSIWBBRequestPayload,
  iExchangeSIWBBAuthorizationCodePayload,
  iFetchMetadataDirectlyPayload,
  iFilterCollectionApprovalsPayload,
  iGenericBlockinVerifyPayload,
  iGenericVerifyAssetsPayload,
  iGetActiveAuthorizationsPayload,
  iGetAllListingsPayload,
  iGetBrowsePayload,
  iGetCandlestickDataPayload,
  iGetClaimAttemptsPayload,
  iGetClaimPayload,
  iGetClaimsPayloadV1,
  iGetCollectionOffersPayload,
  iGetCreatorPluginsPayload,
  iGetDeveloperAppPayload,
  iGetDeveloperAppsPayload,
  iGetDynamicDataStorePayload,
  iGetDynamicDataStoresPayload,
  iGetDynamicDataStoreValuePayload,
  iGetDynamicDataStoreValuesPaginatedPayload,
  iGetGatedContentForClaimPayload,
  iGetIntentsPayload,
  iGetLiquidityPairPriceHistoryPayload,
  iGetListingsForTokenIdPayload,
  iGetOffersForTokenIdPayload,
  iGetOnChainDynamicStoreValuesPaginatedPayload,
  iGetOrderbookDepthPayload,
  iGetPluginErrorsPayload,
  iGetPluginPayload,
  iGetPluginsPayload,
  iGetPoolsBatchPayload,
  iGetPredictionDetailPayload,
  iGetPredictionPricesPayload,
  iGetPredictionsPayload,
  iGetReservedClaimCodesPayload,
  iGetSearchPayload,
  iGetSignInChallengePayload,
  iGetSIWBBRequestsForDeveloperAppPayload,
  iGetStatusPayload,
  iGetSwapActivitiesPayload,
  iGetSwapAssetsPayload,
  iGetSwapBalancesPayload,
  iGetSwapChainsPayload,
  iGetSwapStatusPayload,
  iGetTokensFromFaucetPayload,
  iGetUserBalancesPayload,
  iGetUtilityPagePayload,
  iGetVoteByProposalIdPayload,
  iGetVotesByCollectionPayload,
  iGetVotesByVoterPayload,
  iOauthRevokePayload,
  iPerformStoreActionBatchWithBodyAuthPayload,
  iPerformStoreActionSingleWithBodyAuthPayload,
  iRotateSIWBBRequestPayload,
  iSearchClaimsPayload,
  iSearchDeveloperAppsPayload,
  iSearchDynamicDataStoresPayload,
  iSearchPluginsPayload,
  iSignOutPayload,
  iSimulateClaimPayload,
  iSimulateTxEvmPayload,
  iTrackSwapPayload,
  iUpdateAccountInfoPayload,
  iUpdateClaimPayload,
  iUpdateDeveloperAppPayload,
  iUpdateDynamicDataStorePayload,
  iUpdatePluginPayload,
  iVerifySignInPayload
} from './requests/requests.js';
import type {
  iGetClaimActivityForUserPayload,
  iGetCollectionAmountTrackersPayload,
  iGetCollectionChallengeTrackersPayload,
  iGetCollectionListingsPayload,
  iGetCollectionOwnersPayload,
  iGetCollectionTransferActivityPayload,
  iGetPointsActivityForUserPayload,
  iGetSiwbbRequestsForUserPayload,
  iGetTokensViewForUserPayload,
  iGetTransferActivityForUserPayload
} from './requests/wrappers.js';

/**
 * Consolidated map of `BitBadgesAPI` request payloads validated by the SDK.
 *
 * Keeping all payload types in a single discriminated union allows `typia` to
 * emit shared nested object validators once instead of duplicating them across
 * 95+ individual call sites, while this module is dynamically imported on
 * first API method invocation so initial bundles pay zero validator overhead.
 */
export type ApiPayloadMap = {
  iAddApprovalDetailsToOffChainStoragePayload: iAddApprovalDetailsToOffChainStoragePayload;
  iAddToIpfsPayload: iAddToIpfsPayload;
  iBroadcastTxEvmPayload: iBroadcastTxEvmPayload;
  iCheckSignInStatusPayload: iCheckSignInStatusPayload;
  iCompleteClaimPayload: iCompleteClaimPayload;
  iCreateClaimPayload: iCreateClaimPayload;
  iCreateDeveloperAppPayload: iCreateDeveloperAppPayload;
  iCreateDynamicDataStorePayload: iCreateDynamicDataStorePayload;
  iCreatePluginPayload: iCreatePluginPayload;
  iCreateSIWBBRequestPayload: iCreateSIWBBRequestPayload;
  iDeleteClaimPayload: iDeleteClaimPayload;
  iDeleteDeveloperAppPayload: iDeleteDeveloperAppPayload;
  iDeleteDynamicDataStorePayload: iDeleteDynamicDataStorePayload;
  iDeletePluginPayload: iDeletePluginPayload;
  iDeleteSIWBBRequestPayload: iDeleteSIWBBRequestPayload;
  iEstimateSwapPayload: iEstimateSwapPayload;
  iExchangeSIWBBAuthorizationCodePayload: iExchangeSIWBBAuthorizationCodePayload;
  iFetchMetadataDirectlyPayload: iFetchMetadataDirectlyPayload;
  iFilterCollectionApprovalsPayload: iFilterCollectionApprovalsPayload;
  iFilterSuggestionsPayload: iFilterSuggestionsPayload;
  iGenericBlockinVerifyPayload: iGenericBlockinVerifyPayload;
  iGenericVerifyAssetsPayload: iGenericVerifyAssetsPayload;
  iGetActiveAuthorizationsPayload: iGetActiveAuthorizationsPayload;
  iGetAllListingsPayload: iGetAllListingsPayload;
  iGetBrowsePayload: iGetBrowsePayload;
  iGetCandlestickDataPayload: iGetCandlestickDataPayload;
  iGetClaimActivityForUserPayload: iGetClaimActivityForUserPayload;
  iGetClaimAttemptsPayload: iGetClaimAttemptsPayload;
  iGetClaimPayload: iGetClaimPayload;
  iGetClaimsPayloadV1: iGetClaimsPayloadV1;
  iGetCollectionAmountTrackersPayload: iGetCollectionAmountTrackersPayload;
  iGetCollectionChallengeTrackersPayload: iGetCollectionChallengeTrackersPayload;
  iGetCollectionListingsPayload: iGetCollectionListingsPayload;
  iGetCollectionOffersPayload: iGetCollectionOffersPayload;
  iGetCollectionOwnersPayload: iGetCollectionOwnersPayload;
  iGetCollectionTransferActivityPayload: iGetCollectionTransferActivityPayload;
  iGetCreatorPluginsPayload: iGetCreatorPluginsPayload;
  iGetDeveloperAppPayload: iGetDeveloperAppPayload;
  iGetDeveloperAppsPayload: iGetDeveloperAppsPayload;
  iGetDynamicDataStorePayload: iGetDynamicDataStorePayload;
  iGetDynamicDataStoresPayload: iGetDynamicDataStoresPayload;
  iGetDynamicDataStoreValuePayload: iGetDynamicDataStoreValuePayload;
  iGetDynamicDataStoreValuesPaginatedPayload: iGetDynamicDataStoreValuesPaginatedPayload;
  iGetGatedContentForClaimPayload: iGetGatedContentForClaimPayload;
  iGetIntentsPayload: iGetIntentsPayload;
  iGetLiquidityPairPriceHistoryPayload: iGetLiquidityPairPriceHistoryPayload;
  iGetListingsForTokenIdPayload: iGetListingsForTokenIdPayload;
  iGetOffersForTokenIdPayload: iGetOffersForTokenIdPayload;
  iGetOnChainDynamicStoreValuesPaginatedPayload: iGetOnChainDynamicStoreValuesPaginatedPayload;
  iGetOrderbookDepthPayload: iGetOrderbookDepthPayload;
  iGetPluginErrorsPayload: iGetPluginErrorsPayload;
  iGetPluginPayload: iGetPluginPayload;
  iGetPluginsPayload: iGetPluginsPayload;
  iGetPointsActivityForUserPayload: iGetPointsActivityForUserPayload;
  iGetPoolsBatchPayload: iGetPoolsBatchPayload;
  iGetPredictionDetailPayload: iGetPredictionDetailPayload;
  iGetPredictionPricesPayload: iGetPredictionPricesPayload;
  iGetPredictionsPayload: iGetPredictionsPayload;
  iGetReservedClaimCodesPayload: iGetReservedClaimCodesPayload;
  iGetSearchPayload: iGetSearchPayload<NumberType>;
  iGetSignInChallengePayload: iGetSignInChallengePayload;
  iGetSIWBBRequestsForDeveloperAppPayload: iGetSIWBBRequestsForDeveloperAppPayload;
  iGetSiwbbRequestsForUserPayload: iGetSiwbbRequestsForUserPayload;
  iGetStatusPayload: iGetStatusPayload;
  iGetSwapActivitiesPayload: iGetSwapActivitiesPayload;
  iGetSwapAssetsPayload: iGetSwapAssetsPayload;
  iGetSwapBalancesPayload: iGetSwapBalancesPayload;
  iGetSwapChainsPayload: iGetSwapChainsPayload;
  iGetSwapStatusPayload: iGetSwapStatusPayload;
  iGetTokensFromFaucetPayload: iGetTokensFromFaucetPayload;
  iGetTokensViewForUserPayload: iGetTokensViewForUserPayload;
  iGetTransferActivityForUserPayload: iGetTransferActivityForUserPayload;
  iGetUserBalancesPayload: iGetUserBalancesPayload;
  iGetUtilityPagePayload: iGetUtilityPagePayload;
  iGetVoteByProposalIdPayload: iGetVoteByProposalIdPayload;
  iGetVotesByCollectionPayload: iGetVotesByCollectionPayload;
  iGetVotesByVoterPayload: iGetVotesByVoterPayload;
  iOauthRevokePayload: iOauthRevokePayload;
  iPerformStoreActionBatchWithBodyAuthPayload: iPerformStoreActionBatchWithBodyAuthPayload;
  iPerformStoreActionSingleWithBodyAuthPayload: iPerformStoreActionSingleWithBodyAuthPayload;
  iRotateSIWBBRequestPayload: iRotateSIWBBRequestPayload;
  iSearchClaimsPayload: iSearchClaimsPayload;
  iSearchDeveloperAppsPayload: iSearchDeveloperAppsPayload;
  iSearchDynamicDataStoresPayload: iSearchDynamicDataStoresPayload;
  iSearchPluginsPayload: iSearchPluginsPayload;
  iSignOutPayload: iSignOutPayload;
  iSimulateClaimPayload: iSimulateClaimPayload;
  iSimulateTxEvmPayload: iSimulateTxEvmPayload;
  iTrackSwapPayload: iTrackSwapPayload;
  iUpdateAccountInfoPayload: iUpdateAccountInfoPayload;
  iUpdateClaimPayload: iUpdateClaimPayload;
  iUpdateDeveloperAppPayload: iUpdateDeveloperAppPayload;
  iUpdateDynamicDataStorePayload: iUpdateDynamicDataStorePayload;
  iUpdatePluginPayload: iUpdatePluginPayload;
  iVerifySignInPayload: iVerifySignInPayload;
};

export type ApiPayloadKind = keyof ApiPayloadMap;

type ApiPayloadEnvelope = {
  [K in ApiPayloadKind]: { kind: K; payload: ApiPayloadMap[K] };
}[ApiPayloadKind];

const validateApiPayloadEnvelope = typia.createValidate<ApiPayloadEnvelope>();

function stripPayloadPrefix(errors: typia.IValidation.IError[]): typia.IValidation.IError[] {
  return errors.map((err) => ({
    ...err,
    path: err.path === '$input.payload' ? '$input' : err.path.replace(/^\$input\.payload(?=\.|\[)/, '$input')
  }));
}

export function validateApiPayload<K extends ApiPayloadKind>(kind: K, payload: unknown): typia.IValidation<ApiPayloadMap[K]> {
  const res = validateApiPayloadEnvelope({ kind, payload });
  if (res.success) {
    return {
      success: true,
      data: res.data.payload as ApiPayloadMap[K]
    };
  }
  return {
    success: false,
    errors: stripPayloadPrefix(res.errors),
    data: payload
  };
}

export function assertValidApiPayload<K extends ApiPayloadKind>(kind: K, payload: unknown): void {
  const validateRes = validateApiPayload(kind, payload);
  if (!validateRes.success) {
    throw new Error('Invalid payload: ' + JSON.stringify(validateRes.errors));
  }
}

export function assertString(value: string): string {
  return typia.assert<string>(value);
}
