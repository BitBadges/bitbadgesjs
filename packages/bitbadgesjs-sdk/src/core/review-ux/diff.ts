/**
 * On-chain diff checks — compare the proposed transaction against the existing
 * on-chain collection passed via ReviewContext.onChainCollection.
 *
 * Ported from the update-specific section of frontend reviewItems.ts.
 */

import type { Finding } from '../review-types.js';
import type { UxCheck } from './shared.js';

function unwrapJsonValue(v: unknown, key: string): unknown {
  if ((typeof v === 'object' && v !== null) || typeof v === 'function' || typeof v === 'bigint') {
    const toJSON = (v as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      v = toJSON.call(v, key);
    }
  }
  if (typeof v === 'object' && v !== null) {
    if (v instanceof Number) {
      try {
        Number.prototype.valueOf.call(v);
        return Number(v);
      } catch {
        // Plain object inheriting Number.prototype without [[NumberData]] slot serializes as {}
      }
    } else if (v instanceof String) {
      try {
        String.prototype.valueOf.call(v);
        return String(v);
      } catch {
        // Plain object inheriting String.prototype without [[StringData]] slot serializes as {}
      }
    } else if (v instanceof Boolean) {
      try {
        return Boolean.prototype.valueOf.call(v);
      } catch {
        // Plain object inheriting Boolean.prototype without [[BooleanData]] slot serializes as {}
      }
    } else if (v instanceof BigInt) {
      try {
        return BigInt.prototype.valueOf.call(v);
      } catch {
        // Plain object inheriting BigInt.prototype without [[BigIntData]] slot serializes as {}
      }
    }
  }
  return v;
}

function isJsonOmitted(v: unknown): boolean {
  return v === undefined || typeof v === 'function' || typeof v === 'symbol';
}

function normalizeJsonPrimitive(v: unknown, inArray: boolean): unknown {
  if (typeof v === 'number') {
    return Number.isFinite(v) ? v : null;
  }
  if (inArray && isJsonOmitted(v)) {
    return null;
  }
  return v;
}

/**
 * Structural equality predicate matching `JSON.stringify(a) === JSON.stringify(b)` on all
 * JSON-serializable values (preserving key order, `toJSON` hooks, boxed primitives,
 * `NaN`/`Infinity` -> `null`, omitted object keys, and `null`-coerced array holes) without
 * allocating serialized JSON strings. Short-circuits on the first structural mismatch, so
 * unvisited unserializable (`BigInt` / circular) subtrees behind an earlier difference return `false`.
 */
export function jsonStringifyEqual(a: unknown, b: unknown): boolean {
  return jsonEqualWalk(a, b, '', false, false, null, null);
}

function jsonEqualWalk(
  rawA: unknown,
  rawB: unknown,
  key: string,
  inArray: boolean,
  alreadyUnwrapped: boolean,
  seenA: Set<object> | null,
  seenB: Set<object> | null
): boolean {
  const a = normalizeJsonPrimitive(alreadyUnwrapped ? rawA : unwrapJsonValue(rawA, key), inArray);
  const b = normalizeJsonPrimitive(alreadyUnwrapped ? rawB : unwrapJsonValue(rawB, key), inArray);

  if (typeof a === 'bigint' || typeof b === 'bigint') {
    throw new TypeError('Do not know how to serialize a BigInt');
  }

  if (isJsonOmitted(a)) return isJsonOmitted(b);
  if (isJsonOmitted(b)) return false;

  if (a === b && (a === null || typeof a !== 'object')) {
    return true;
  }

  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }

  const isArrA = Array.isArray(a);
  if (isArrA !== Array.isArray(b)) return false;

  const nextSeenA = seenA ?? new Set<object>();
  const nextSeenB = seenB ?? new Set<object>();
  if (nextSeenA.has(a) || nextSeenB.has(b)) {
    throw new TypeError('Converting circular structure to JSON');
  }
  nextSeenA.add(a);
  nextSeenB.add(b);

  try {
    if (isArrA) {
      const arrA = a as unknown[];
      const arrB = b as unknown[];
      if (arrA.length !== arrB.length) return false;
      for (let i = 0; i < arrA.length; i++) {
        if (!jsonEqualWalk(arrA[i], arrB[i], String(i), true, false, nextSeenA, nextSeenB)) {
          return false;
        }
      }
      return true;
    }

    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA);
    const keysB = Object.keys(objB);
    let ia = 0;
    let ib = 0;

    while (true) {
      let ka: string | undefined;
      let va: unknown;
      // complexity-ok: single monotonic pass over keysA skipping JSON-omitted properties
      while (ia < keysA.length) {
        const k = keysA[ia++];
        const v = unwrapJsonValue(objA[k], k);
        if (!isJsonOmitted(v)) {
          ka = k;
          va = v;
          break;
        }
      }

      let kb: string | undefined;
      let vb: unknown;
      // complexity-ok: single monotonic pass over keysB skipping JSON-omitted properties
      while (ib < keysB.length) {
        const k = keysB[ib++];
        const v = unwrapJsonValue(objB[k], k);
        if (!isJsonOmitted(v)) {
          kb = k;
          vb = v;
          break;
        }
      }

      if (ka === undefined && kb === undefined) return true;
      if (ka !== kb) return false;

      if (!jsonEqualWalk(va, vb, ka!, false, true, nextSeenA, nextSeenB)) {
        return false;
      }
    }
  } finally {
    nextSeenA.delete(a);
    nextSeenB.delete(b);
  }
}

function normalizeOnChain(oc: any): any {
  if (!oc || typeof oc !== 'object') return oc;
  // Frontend hydrated shape already has collectionApprovals at the top level.
  // Indexer cache shape may wrap the actual collection under a `collection` key.
  if (Array.isArray(oc.collectionApprovals)) return oc;
  if (oc.collection && typeof oc.collection === 'object') return oc.collection;
  return oc;
}

export const diffChecks: UxCheck[] = [
  (value, ctx) => {
    const out: Finding[] = [];
    const onChain = normalizeOnChain(ctx.onChainCollection);
    // collectionId is an ID, stays string (BigIntify doesn't touch it)
    const isUpdate = value?.collectionId && value.collectionId !== '0' && value?.updateCollectionApprovals;
    if (!isUpdate || !onChain) return out;

    const onChainApprovals: any[] = onChain.collectionApprovals || [];
    const proposedApprovals: any[] = value.collectionApprovals || [];

    // Deleted approvals
    const proposedIds = new Set(proposedApprovals.map((a: any) => a.approvalId));
    const deleted = onChainApprovals.filter((a: any) => a.approvalId && !proposedIds.has(a.approvalId));
    if (deleted.length > 0) {
      const names = deleted.map((a: any) => a.approvalId).slice(0, 3).join(', ');
      const count = deleted.length;
      out.push({
        code: 'review.ux.diff_deleted_approvals',
        severity: 'critical',
        source: 'ux',
        category: 'diff',
        title: {
          en: 'Existing approval rules removed'
        },
        detail: {
          en: `${count} existing approval rule(s) will be removed: ${names}. All accumulated state (claim counts, transfer limits) for these rules will be lost.`
        },
        recommendation: {
          en: 'If this is unintentional, add the removed approval rules back with their original IDs'
        }
      });
    }

    // Tracker ID changes
    const onChainById = new Map(onChainApprovals.map((a: any) => [a.approvalId, a]));
    for (const proposed of proposedApprovals) {
      const existing: any = onChainById.get(proposed.approvalId);
      if (!existing) continue;
      const ec = existing.approvalCriteria || {};
      const pc = proposed.approvalCriteria || {};
      const changes: string[] = [];

      const et = ec.maxNumTransfers?.amountTrackerId;
      const pt = pc.maxNumTransfers?.amountTrackerId;
      if (et && et !== pt) changes.push('transfer tracker');

      const ea = ec.approvalAmounts?.amountTrackerId;
      const pa = pc.approvalAmounts?.amountTrackerId;
      if (ea && ea !== pa) changes.push('amount tracker');

      const ech = ec.predeterminedBalances?.orderCalculationMethod?.challengeTrackerId;
      const pch = pc.predeterminedBalances?.orderCalculationMethod?.challengeTrackerId;
      if (ech && ech !== pch) changes.push('challenge tracker');

      if (changes.length > 0) {
        const name = proposed.approvalId;
        const trackers = changes.join(', ');
        out.push({
          code: 'review.ux.diff_tracker_id_changed',
          severity: 'critical',
          source: 'ux',
          category: 'diff',
          title: {
            en: `Tracker ID changed on "${name}"`
          },
          detail: {
            en: `The ${trackers} ID was changed on an existing approval. This loses all accumulated state (used claims, transfer counts, amount tracking). If you want a fresh state, create a new approval instead.`
          },
          recommendation: {
            en: `Restore the original tracker IDs on "${name}" to preserve on-chain state`
          }
        });
      }
    }

    // Claim plugin diffs
    for (const proposed of proposedApprovals) {
      const existing: any = onChainById.get(proposed.approvalId);
      if (!existing) continue;
      const existingChallenges: any[] = existing.approvalCriteria?.merkleChallenges || [];
      const proposedChallenges: any[] = proposed.approvalCriteria?.merkleChallenges || [];
      for (let ci = 0; ci < Math.max(existingChallenges.length, proposedChallenges.length); ci++) {
        const eMc = existingChallenges[ci];
        const pMc = proposedChallenges[ci];
        const ePlugins: any[] = eMc?.claimConfig?.plugins || [];
        const pPlugins: any[] = pMc?.claimConfig?.plugins || [];
        const claimLabel = pMc?.claimConfig?.label || eMc?.claimConfig?.label || proposed.approvalId || 'unnamed';
        if (ePlugins.length === 0 && pPlugins.length === 0) continue;

        const pByInstance = new Map(pPlugins.filter((p: any) => p.instanceId).map((p: any) => [p.instanceId, p]));

        const deletedPlugins = ePlugins.filter((p: any) => p.instanceId && !pByInstance.has(p.instanceId));
        if (deletedPlugins.length > 0) {
          const names = deletedPlugins.map((p: any) => p.pluginId).join(', ');
          out.push({
            code: 'review.ux.diff_claim_plugins_deleted',
            severity: 'warning',
            source: 'ux',
            category: 'diff',
            title: {
              en: `Claim plugins removed on "${claimLabel}"`
            },
            detail: {
              en: `The following claim plugins were removed: ${names}. This may invalidate existing claim flows and affect users who have already started claiming.`
            },
            recommendation: {
              en: 'Verify that removing these plugins is intentional and won\'t break existing claim flows'
            }
          });
        }

        const eByInstance = new Map(ePlugins.filter((p: any) => p.instanceId).map((p: any) => [p.instanceId, p]));
        for (const pp of pPlugins) {
          if (!pp.instanceId) continue;
          const ep: any = eByInstance.get(pp.instanceId);
          if (!ep) continue;
          const paramsChanged =
            !jsonStringifyEqual(ep.publicParams, pp.publicParams) ||
            !jsonStringifyEqual(ep.privateParams, pp.privateParams);
          if (paramsChanged) {
            out.push({
              code: 'review.ux.diff_claim_plugin_params_changed',
              severity: 'warning',
              source: 'ux',
              category: 'diff',
              title: {
                en: `Claim plugin "${pp.pluginId}" params changed on "${claimLabel}"`
              },
              detail: {
                en: 'The parameters for this claim plugin were modified. This may affect existing claim state and could cause mismatches between off-chain claims and on-chain limits.'
              },
              recommendation: {
                en: 'Verify the parameter changes are intentional and won\'t cause state mismatches with on-chain counters'
              }
            });
          }
        }
      }
    }

    return out;
  }
];
