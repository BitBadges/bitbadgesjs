/** Shared collection fetch, normalization, and validation for standard command boundaries. */
import { BitBadgesCollection } from '../../api-indexer/BitBadgesCollection.js';
import { BigIntify } from '../../common/string-numbers.js';
import { callIndexer, type IndexerNetworkFlags } from './indexer-options.js';

/** Unwrap `{collection}|raw` and normalize numeric strings → bigint. */
export function normalizeCollection(res: any): any {
  const raw = res?.collection ?? res;
  if (!raw) return raw;
  try {
    return new BitBadgesCollection(raw).convert(BigIntify);
  } catch {
    return raw;
  }
}

/** Fetch a collection by ID from the indexer and normalize numeric strings → bigint. */
export async function fetchCollection(collectionId: string, opts: IndexerNetworkFlags): Promise<any> {
  return normalizeCollection(await callIndexer('GET', `/collection/${encodeURIComponent(collectionId)}`, opts));
}

export interface CollectionValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/** Throw validation failures so the command catch emits the structured error envelope. */
export function validateCollectionOrExit(
  collection: any,
  ctx: string,
  validate: (c: any) => CollectionValidationResult,
  label: string
): void {
  if (!collection) throw new Error(`collection not found while running ${ctx}. Re-read the collection before retrying.`);
  const result = validate(collection);
  if (!result.valid) {
    throw new Error(`collection is not a valid ${label} (failed in ${ctx}): ${result.errors.join('; ')}. Inspect the collection and choose a supported standard action.`);
  }
  if (result.warnings.length > 0 && process.env.BB_QUIET !== '1') {
    process.stderr.write(`Warnings for ${ctx}:\n`);
    for (const w of result.warnings) process.stderr.write(`  - ${w}\n`);
  }
}

/** Build a bound `(collection, ctx) => void` validator for a standard command. */
export function createCollectionValidator(
  validate: (c: any) => CollectionValidationResult,
  label: string
): (collection: any, ctx: string) => void {
  return (collection: any, ctx: string) => validateCollectionOrExit(collection, ctx, validate, label);
}

/** Build a bound `(collection, ctx) => void` validator from a boolean protocol predicate. */
export function createCollectionPredicateValidator(
  predicate: (c: any) => boolean,
  label: string
): (collection: any, ctx: string) => void {
  return (collection: any, ctx: string) => {
    if (!collection) throw new Error(`Collection not found while running ${ctx}. Re-read the collection before retrying.`);
    if (!predicate(collection)) {
      throw new Error(`Collection is not a valid ${label} collection (failed in ${ctx}). Inspect the collection and choose a supported standard action.`);
    }
  };
}
