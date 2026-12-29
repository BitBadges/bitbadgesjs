import typia from 'typia';
import type { iGetAccountPayload, iGetAccountsPayload } from './requests/accountPayloads.js';
import type {
  iFilterTokensInCollectionPayload,
  iGetBalanceByAddressPayload,
  iGetCollectionsPayload,
  iGetOwnersPayload,
  iGetTokenActivityPayload,
  iRefreshMetadataPayload
} from './requests/collections.js';

/**
 * Consolidated map of request payloads validated by `BitBadgesCollection`,
 * `BitBadgesUserInfo`, and shared balance-fetch routes.
 *
 * Kept separate from `apiPayloadValidators.ts` so model classes remain acyclic
 * with respect to `requests/requests.ts` and `requests/wrappers.ts`, and callers
 * that only use collection/account model helpers load a minimal validator chunk.
 */
export type ModelPayloadMap = {
  iFilterTokensInCollectionPayload: iFilterTokensInCollectionPayload;
  iGetAccountPayload: iGetAccountPayload;
  iGetAccountsPayload: iGetAccountsPayload;
  iGetBalanceByAddressPayload: iGetBalanceByAddressPayload;
  iGetCollectionsPayload: iGetCollectionsPayload;
  iGetOwnersPayload: iGetOwnersPayload;
  iGetTokenActivityPayload: iGetTokenActivityPayload;
  iRefreshMetadataPayload: iRefreshMetadataPayload;
};

export type ModelPayloadKind = keyof ModelPayloadMap;

type ModelPayloadEnvelope = {
  [K in ModelPayloadKind]: { kind: K; payload: ModelPayloadMap[K] };
}[ModelPayloadKind];

const validateModelPayloadEnvelope = typia.createValidate<ModelPayloadEnvelope>();

function stripPayloadPrefix(errors: typia.IValidation.IError[]): typia.IValidation.IError[] {
  return errors.map((err) => ({
    ...err,
    path: err.path === '$input.payload' ? '$input' : err.path.replace(/^\$input\.payload(?=\.|\[)/, '$input')
  }));
}

export function validateModelPayload<K extends ModelPayloadKind>(kind: K, payload: unknown): typia.IValidation<ModelPayloadMap[K]> {
  const res = validateModelPayloadEnvelope({ kind, payload });
  if (res.success) {
    return {
      success: true,
      data: res.data.payload as ModelPayloadMap[K]
    };
  }
  return {
    success: false,
    errors: stripPayloadPrefix(res.errors),
    data: payload
  };
}

export function assertValidModelPayload<K extends ModelPayloadKind>(kind: K, payload: unknown): void {
  const validateRes = validateModelPayload(kind, payload);
  if (!validateRes.success) {
    throw new Error('Invalid payload: ' + JSON.stringify(validateRes.errors));
  }
}
