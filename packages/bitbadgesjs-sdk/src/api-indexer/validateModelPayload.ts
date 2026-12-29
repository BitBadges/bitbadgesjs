import type * as ModelPayloadValidators from './modelPayloadValidators.js';
import type { ModelPayloadKind } from './modelPayloadValidators.js';

type ModelPayloadValidatorsModule = typeof ModelPayloadValidators;

let modelValidatorsPromise: Promise<ModelPayloadValidatorsModule> | undefined;

function loadModelPayloadValidators(): Promise<ModelPayloadValidatorsModule> {
  if (!modelValidatorsPromise) {
    modelValidatorsPromise = import('./modelPayloadValidators.js').catch((err) => {
      modelValidatorsPromise = undefined;
      throw err;
    });
  }
  return modelValidatorsPromise;
}

export async function assertValidModelPayload<K extends ModelPayloadKind>(kind: K, payload: unknown): Promise<void> {
  const { assertValidModelPayload: assertValid } = await loadModelPayloadValidators();
  assertValid(kind, payload);
}
