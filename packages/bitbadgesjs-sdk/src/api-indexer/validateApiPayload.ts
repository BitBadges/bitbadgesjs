import type * as ApiPayloadValidators from './apiPayloadValidators.js';
import type { ApiPayloadKind } from './apiPayloadValidators.js';

type ApiPayloadValidatorsModule = typeof ApiPayloadValidators;

let validatorsPromise: Promise<ApiPayloadValidatorsModule> | undefined;

function loadApiPayloadValidators(): Promise<ApiPayloadValidatorsModule> {
  if (!validatorsPromise) {
    validatorsPromise = import('./apiPayloadValidators.js').catch((err) => {
      validatorsPromise = undefined;
      throw err;
    });
  }
  return validatorsPromise;
}

export async function assertValidApiPayload<K extends ApiPayloadKind>(kind: K, payload: unknown): Promise<void> {
  const { assertValidApiPayload: assertValid } = await loadApiPayloadValidators();
  assertValid(kind, payload);
}

export async function assertApiString(value: string): Promise<void> {
  const { assertString } = await loadApiPayloadValidators();
  assertString(value);
}
