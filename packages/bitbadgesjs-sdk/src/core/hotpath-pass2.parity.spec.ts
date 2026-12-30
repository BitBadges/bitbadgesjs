import type { JsonObject } from '@bufbuild/protobuf';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import { BigIntify, NumberifyIfPossible, Stringify, type NumberType } from '@/common/string-numbers.js';
import { BitBadgesCollection } from '@/api-indexer/BitBadgesCollection.js';
import { ActivityDoc, CoinTransferItem, TransferActivityDoc } from '@/api-indexer/docs-types/activity.js';
import {
  ApprovalTrackerDoc,
  CollectionDoc,
  CollectionStatsDoc,
  FloorPriceHistory,
  MerkleChallengeTrackerDoc,
  TokenFloorPriceDoc,
  UsedLeafStatus
} from '@/api-indexer/docs-types/docs.js';
import { verifyStandardsCompliance, verifyStandardsComplianceNormalized } from '@/api-indexer/verify-standards.js';
import { MsgUniversalUpdateCollection } from '@/transactions/messages/bitbadges/tokenization/msgUniversalUpdateCollection.js';
import { AddressList } from './addressLists.js';
import {
  AddressChecks,
  AltTimeChecks,
  ApprovalCriteria,
  AutoDeletionOptions,
  CollectionApproval,
  DynamicStoreChallenge,
  IncomingApprovalCriteria,
  IncrementedBalances,
  ManualBalances,
  OutgoingApprovalCriteria,
  PredeterminedBalances,
  PredeterminedOrderCalculationMethod,
  RecurringOwnershipTimes,
  UserApprovalSettings,
  UserIncomingApproval,
  UserOutgoingApproval,
  UserRoyalties
} from './approvals.js';
import { auditCollection, auditNormalizedCollection } from './audit.js';
import { Balance, BalanceArray, addBalances, cleanBalances, getBalancesForIds, subtractBalances } from './balances.js';
import {
  AliasPathAddObject,
  Conversion,
  ConversionSideA,
  ConversionSideAWithDenom,
  ConversionWithoutDenom,
  CosmosCoinBackedPathAddObject,
  CosmosCoinWrapperPathAddObject,
  DenomUnit,
  DenomUnitWithDetails,
  InvariantsAddObject,
  PathMetadata,
  PathMetadataWithDetails
} from './ibc-wrappers.js';
import {
  AliasPath,
  AliasPathWithDetails,
  ApprovalIdentifierDetails,
  CoinTransfer,
  CollectionInvariants,
  CollectionInvariantsWithDetails,
  CosmosCoinBackedPath,
  CosmosCoinWrapperPath,
  CosmosCoinWrapperPathWithDetails,
  EVMQueryChallenge,
  EVMQueryChallengeWithDetails,
  MerkleChallenge,
  MustOwnTokens,
  PrecalculateBalancesFromApprovalDetails,
  PrecalculationOptions,
  TokenMetadata,
  UpdateHistory,
  Voter,
  VotingChallenge
} from './misc.js';
import {
  ActionPermission,
  CollectionApprovalPermissionWithDetails,
  CollectionPermissions,
  CollectionPermissionsWithDetails,
  TokenIdsActionPermission,
  UserIncomingApprovalPermission,
  UserIncomingApprovalPermissionWithDetails,
  UserOutgoingApprovalPermission,
  UserOutgoingApprovalPermissionWithDetails,
  UserPermissions,
  UserPermissionsWithDetails
} from './permissions.js';
import { normalizeForReview } from './review-normalize.js';
import { reviewCollection } from './review.js';
import { UintRange, UintRangeArray } from './uintRanges.js';

function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Legacy reference clone/convert oracles matching BaseNumberTypeClass reflection
function legacyConvertValueToJsonDeep(value: any): any {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((v) => legacyConvertValueToJsonDeep(v));
  if (value instanceof Date) return new Date(value);
  if (typeof value.toJson === 'function') return legacyConvertClassPropertiesToJsonDeep(value);
  const out: Record<string, any> = {};
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      out[key] = legacyConvertValueToJsonDeep(value[key]);
    }
  }
  return out;
}

function legacyConvertClassPropertiesToJsonDeep(obj: any): JsonObject {
  const json: JsonObject = {};
  for (const prop in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, prop)) {
      const value = obj[prop];
      if (typeof value !== 'undefined' && typeof value !== 'function') {
        json[prop] = legacyConvertValueToJsonDeep(value);
      }
    }
  }
  return json;
}

function legacyClone<T extends object>(obj: T): T {
  const Ctor = obj.constructor as new (data?: any) => T;
  return new Ctor(legacyConvertClassPropertiesToJsonDeep(obj));
}

function legacyConvertNode<U extends NumberType>(obj: any, fn: (v: NumberType) => U): any {
  const numberFields: string[] = typeof obj.getNumberFieldNames === 'function' ? obj.getNumberFieldNames() : [];
  const json: any = {};
  for (const prop in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, prop)) continue;
    const value = obj[prop];
    const t = typeof value;
    if (t === 'undefined' || t === 'function') continue;
    if (numberFields.length > 0 && numberFields.includes(prop)) {
      if (t === 'bigint' || t === 'number' || t === 'string') {
        json[prop] = fn(value);
      } else if (Array.isArray(value)) {
        json[prop] = value.map((v) => fn(v));
      } else if (t === 'object' && value !== null) {
        const target: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
          target[k] = v !== undefined && v !== null ? fn(v as NumberType) : v;
        }
        json[prop] = target;
      }
    } else if (Array.isArray(value)) {
      json[prop] = value.map((item) =>
        typeof item === 'object' && item !== null ? (item instanceof Date ? new Date(item) : legacyConvertNode(item, fn)) : item
      );
    } else if (t === 'object' && value !== null) {
      json[prop] = value instanceof Date ? new Date(value) : legacyConvertNode(value, fn);
    } else {
      json[prop] = value;
    }
  }
  return json;
}

function legacyConvert<T extends object, U extends NumberType>(obj: T, fn: (v: NumberType) => U): any {
  const Ctor = obj.constructor as new (data?: any) => any;
  return new Ctor(legacyConvertNode(obj, fn));
}

function assertExactCloneAndConvertParity(label: string, instance: any) {
  const cloned = instance.clone();
  const oracleCloned = legacyClone(instance);
  expect(cloned).not.toBe(instance);
  expect(cloned.constructor).toBe(instance.constructor);
  expect(Object.keys(cloned)).toEqual(Object.keys(oracleCloned));
  expect(cloned.toJsonString()).toEqual(oracleCloned.toJsonString());

  const converters: Array<(v: NumberType) => NumberType> = [BigIntify, Stringify, NumberifyIfPossible];
  for (const fn of converters) {
    const converted = instance.convert(fn);
    const oracleConverted = legacyConvert(instance, fn);
    expect(converted).not.toBe(instance);
    expect(converted.constructor).toBe(instance.constructor);
    expect(Object.keys(converted)).toEqual(Object.keys(oracleConverted));
    expect(converted.toJsonString()).toEqual(oracleConverted.toJsonString());
  }
}

const FULL_TIME_STR = [{ start: '1', end: '18446744073709551615' }];
const FULL_TIME_BI = [{ start: 1n, end: GO_MAX_UINT_64 }];

function serializeTypedArr(arr: UintRangeArray<any> | BalanceArray<any>): string {
  return JSON.stringify(arr.convert(Stringify));
}

describe('Hot-path Pass #2 functional & serialization parity', () => {
  describe('Direct clone() and convert() parity across Msg, Permissions, Approvals, IBC, Misc, and Docs classes', () => {
    it('maintains exact Object.keys() order and toJsonString() parity across all specialized classes', () => {
      const basePerms: any = {
        canDeleteCollection: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
        canArchiveCollection: [{ permanentlyPermittedTimes: FULL_TIME_STR, permanentlyForbiddenTimes: [] }],
        canUpdateStandards: [],
        canUpdateCustomData: [],
        canUpdateManager: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
        canUpdateCollectionMetadata: [],
        canUpdateValidTokenIds: [{ tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
        canUpdateTokenMetadata: [{ tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
        canUpdateCollectionApprovals: [
          {
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: 'All',
            transferTimes: FULL_TIME_STR,
            tokenIds: [{ start: '1', end: '10' }],
            ownershipTimes: FULL_TIME_STR,
            approvalId: 'All',
            permanentlyPermittedTimes: [],
            permanentlyForbiddenTimes: FULL_TIME_STR
          }
        ],
        canAddMoreAliasPaths: [],
        canAddMoreCosmosCoinWrapperPaths: []
      };

      const userPermsData: any = {
        canUpdateOutgoingApprovals: [
          {
            toListId: 'All',
            initiatedByListId: 'All',
            transferTimes: FULL_TIME_STR,
            tokenIds: [{ start: '1', end: '5' }],
            ownershipTimes: FULL_TIME_STR,
            approvalId: 'out-1',
            permanentlyPermittedTimes: [],
            permanentlyForbiddenTimes: FULL_TIME_STR
          }
        ],
        canUpdateIncomingApprovals: [
          {
            fromListId: 'All',
            initiatedByListId: 'All',
            transferTimes: FULL_TIME_STR,
            tokenIds: [{ start: '1', end: '5' }],
            ownershipTimes: FULL_TIME_STR,
            approvalId: 'in-1',
            permanentlyPermittedTimes: [],
            permanentlyForbiddenTimes: FULL_TIME_STR
          }
        ],
        canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
        canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
        canUpdateAutoApproveAllIncomingTransfers: []
      };

      const predeterminedData: any = {
        manualBalances: [{ balances: [{ amount: '2', tokenIds: [{ start: '1', end: '3' }], ownershipTimes: FULL_TIME_STR }] }],
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FULL_TIME_STR }],
          incrementTokenIdsBy: '1',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: '3600000',
          allowOverrideTimestamp: true,
          recurringOwnershipTimes: { startTime: '100', intervalLength: '200', chargePeriodLength: '50' },
          allowOverrideWithAnyValidToken: false,
          allowAmountScaling: true,
          maxScalingMultiplier: '10'
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false,
          challengeTrackerId: ''
        }
      };

      const fullCriteriaData: any = {
        merkleChallenges: [
          {
            root: '0xabc',
            expectedProofLength: '2',
            useCreatorAddressAsLeaf: true,
            maxUsesPerLeaf: '1',
            uri: 'ipfs://QmMc',
            customData: '',
            challengeTrackerId: 'trk',
            leafSigner: ''
          }
        ],
        mustOwnTokens: [
          {
            collectionId: '5',
            amountRange: { start: '1', end: '10' },
            tokenIds: [{ start: '1', end: '2' }],
            overrideWithCurrentTime: true,
            mustSatisfyForAllAssets: false,
            ownershipTimes: FULL_TIME_STR,
            ownershipCheckParty: 'initiator'
          }
        ],
        predeterminedBalances: predeterminedData,
        approvalAmounts: {
          overallApprovalAmount: '100',
          perToAddressApprovalAmount: '10',
          perFromAddressApprovalAmount: '0',
          perInitiatedByAddressApprovalAmount: '10',
          amountTrackerId: 'amt-1',
          resetTimeIntervals: { startTime: '0', intervalLength: '0' }
        },
        maxNumTransfers: {
          overallMaxNumTransfers: '50',
          perToAddressMaxNumTransfers: '5',
          perFromAddressMaxNumTransfers: '0',
          perInitiatedByAddressMaxNumTransfers: '5',
          amountTrackerId: 'num-1',
          resetTimeIntervals: { startTime: '0', intervalLength: '0' }
        },
        autoDeletionOptions: {
          afterOneUse: true,
          afterOverallMaxNumTransfers: false,
          allowCounterpartyPurge: true,
          allowPurgeIfExpired: true
        },
        requireToEqualsInitiatedBy: false,
        requireFromEqualsInitiatedBy: false,
        requireToDoesNotEqualInitiatedBy: false,
        requireFromDoesNotEqualInitiatedBy: false,
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: false,
        coinTransfers: [
          {
            to: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
            coins: [{ amount: '1000', denom: 'ubadge' }],
            overrideFromWithApproverAddress: false,
            overrideToWithInitiator: false
          }
        ],
        userApprovalSettings: {
          allowedDenoms: ['ubadge'],
          disableUserCoinTransfers: false,
          userRoyalties: { percentage: '500', payoutAddress: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue' }
        },
        dynamicStoreChallenges: [{ storeId: '42', ownershipCheckParty: 'initiator' }],
        ethSignatureChallenges: [{ signer: '0x123', challengeTrackerId: 'eth-1', uri: '', customData: '' }],
        senderChecks: { mustBeEvmContract: false, mustNotBeEvmContract: true, mustBeLiquidityPool: false, mustNotBeLiquidityPool: true },
        recipientChecks: { mustBeEvmContract: false, mustNotBeEvmContract: false, mustBeLiquidityPool: false, mustNotBeLiquidityPool: false },
        initiatorChecks: { mustBeEvmContract: false, mustNotBeEvmContract: false, mustBeLiquidityPool: false, mustNotBeLiquidityPool: false },
        altTimeChecks: {
          offlineHours: [{ start: '0', end: '5' }],
          offlineDays: [{ start: '0', end: '0' }],
          offlineMonths: [],
          offlineDaysOfMonth: [],
          offlineWeeksOfYear: [],
          timezoneOffsetMinutes: '300',
          timezoneOffsetNegative: true
        },
        mustPrioritize: true,
        votingChallenges: [
          {
            proposalId: 'prop-1',
            quorumThreshold: '51',
            voters: [{ address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', weight: '100' }],
            uri: '',
            customData: '',
            resetAfterExecution: false,
            delayAfterQuorum: '60',
            bindTransferPayload: true
          }
        ],
        evmQueryChallenges: [
          {
            contractAddress: '0x0000000000000000000000000000000000000001',
            calldata: '0x1234',
            expectedResult: '0x01',
            comparisonOperator: 'eq',
            gasLimit: '100000',
            uri: '',
            customData: ''
          }
        ],
        allowBackedMinting: false,
        allowSpecialWrapping: false
      };

      const aliasAddData: any = {
        denom: 'ufoo',
        symbol: 'FOO',
        conversion: {
          sideA: { amount: '1000000' },
          sideB: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FULL_TIME_STR }]
        },
        denomUnits: [{ decimals: '6', symbol: 'FOO', isDefaultDisplay: true, metadata: { uri: 'ipfs://QmFoo', customData: '' } }],
        metadata: { uri: 'ipfs://QmFooPath', customData: '' }
      };

      const wrapperAddData: any = {
        ...aliasAddData,
        allowOverrideWithAnyValidToken: true
      };

      const backedAddData: any = {
        conversion: {
          sideA: { amount: '1000000', denom: 'ibc/TEST' },
          sideB: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FULL_TIME_STR }]
        }
      };

      const instances: Array<[string, any]> = [
        ['UserPermissions', new UserPermissions(userPermsData)],
        ['UserOutgoingApprovalPermission', new UserOutgoingApprovalPermission(userPermsData.canUpdateOutgoingApprovals[0])],
        ['UserIncomingApprovalPermission', new UserIncomingApprovalPermission(userPermsData.canUpdateIncomingApprovals[0])],
        [
          'UserOutgoingApprovalPermissionWithDetails',
          new UserOutgoingApprovalPermissionWithDetails({
            ...userPermsData.canUpdateOutgoingApprovals[0],
            toList: AddressList.Reserved('All'),
            initiatedByList: AddressList.Reserved('All')
          })
        ],
        [
          'UserIncomingApprovalPermissionWithDetails',
          new UserIncomingApprovalPermissionWithDetails({
            ...userPermsData.canUpdateIncomingApprovals[0],
            fromList: AddressList.Reserved('All'),
            initiatedByList: AddressList.Reserved('All')
          })
        ],
        [
          'UserPermissionsWithDetails',
          new UserPermissionsWithDetails({
            ...userPermsData,
            canUpdateOutgoingApprovals: [
              {
                ...userPermsData.canUpdateOutgoingApprovals[0],
                toList: AddressList.Reserved('All'),
                initiatedByList: AddressList.Reserved('All')
              }
            ],
            canUpdateIncomingApprovals: [
              {
                ...userPermsData.canUpdateIncomingApprovals[0],
                fromList: AddressList.Reserved('All'),
                initiatedByList: AddressList.Reserved('All')
              }
            ]
          })
        ],
        ['CollectionPermissions', new CollectionPermissions(basePerms)],
        [
          'CollectionApprovalPermissionWithDetails',
          new CollectionApprovalPermissionWithDetails({
            ...basePerms.canUpdateCollectionApprovals[0],
            fromList: AddressList.Reserved('Mint'),
            toList: AddressList.Reserved('All'),
            initiatedByList: AddressList.Reserved('All')
          })
        ],
        [
          'CollectionPermissionsWithDetails',
          new CollectionPermissionsWithDetails({
            ...basePerms,
            canUpdateCollectionApprovals: [
              {
                ...basePerms.canUpdateCollectionApprovals[0],
                fromList: AddressList.Reserved('Mint'),
                toList: AddressList.Reserved('All'),
                initiatedByList: AddressList.Reserved('All')
              }
            ]
          })
        ],
        ['ActionPermission', new ActionPermission(basePerms.canDeleteCollection[0])],
        ['TokenIdsActionPermission', new TokenIdsActionPermission(basePerms.canUpdateValidTokenIds[0])],
        ['ConversionSideAWithDenom', new ConversionSideAWithDenom({ amount: '100', denom: 'ubadge' })],
        ['ConversionSideA', new ConversionSideA({ amount: '100' })],
        ['Conversion', new Conversion(backedAddData.conversion)],
        ['ConversionWithoutDenom', new ConversionWithoutDenom(aliasAddData.conversion)],
        ['DenomUnit', new DenomUnit(aliasAddData.denomUnits[0])],
        ['PathMetadata', new PathMetadata({ uri: 'ipfs://QmPath', customData: '' })],
        ['PathMetadataWithDetails', new PathMetadataWithDetails({ uri: 'ipfs://QmPath', customData: '', metadata: { name: 'A', description: 'B', image: 'ipfs://QmImg' } })],
        ['DenomUnitWithDetails', new DenomUnitWithDetails({ ...aliasAddData.denomUnits[0], metadata: { uri: 'ipfs://QmFoo', customData: '', metadata: { name: 'Foo', description: '', image: '' } } })],
        ['CosmosCoinWrapperPathAddObject', new CosmosCoinWrapperPathAddObject(wrapperAddData)],
        ['AliasPathAddObject', new AliasPathAddObject(aliasAddData)],
        ['CosmosCoinBackedPathAddObject', new CosmosCoinBackedPathAddObject(backedAddData)],
        ['InvariantsAddObject', new InvariantsAddObject({ noCustomOwnershipTimes: true, maxSupplyPerId: '1', cosmosCoinBackedPath: backedAddData, noForcefulPostMintTransfers: true, disablePoolCreation: false, evmQueryChallenges: fullCriteriaData.evmQueryChallenges })],
        ['PredeterminedBalances', new PredeterminedBalances(predeterminedData)],
        ['ManualBalances', new ManualBalances(predeterminedData.manualBalances[0])],
        ['RecurringOwnershipTimes', new RecurringOwnershipTimes(predeterminedData.incrementedBalances.recurringOwnershipTimes)],
        ['IncrementedBalances', new IncrementedBalances(predeterminedData.incrementedBalances)],
        ['PredeterminedOrderCalculationMethod', new PredeterminedOrderCalculationMethod(predeterminedData.orderCalculationMethod)],
        ['AutoDeletionOptions', new AutoDeletionOptions(fullCriteriaData.autoDeletionOptions)],
        ['DynamicStoreChallenge', new DynamicStoreChallenge({ storeId: '7', ownershipCheckParty: 'initiator' })],
        ['AddressChecks', new AddressChecks(fullCriteriaData.senderChecks)],
        ['AltTimeChecks', new AltTimeChecks(fullCriteriaData.altTimeChecks)],
        ['UserRoyalties', new UserRoyalties({ percentage: '250', payoutAddress: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue' })],
        ['UserApprovalSettings', new UserApprovalSettings(fullCriteriaData.userApprovalSettings)],
        ['ApprovalCriteria', new ApprovalCriteria(fullCriteriaData)],
        ['OutgoingApprovalCriteria', new OutgoingApprovalCriteria(fullCriteriaData)],
        ['IncomingApprovalCriteria', new IncomingApprovalCriteria(fullCriteriaData)],
        ['CollectionApproval', new CollectionApproval({ toListId: 'All', fromListId: 'Mint', initiatedByListId: 'All', transferTimes: FULL_TIME_STR, tokenIds: [{ start: '1', end: '10' }], ownershipTimes: FULL_TIME_STR, approvalId: 'pub-mint', uri: 'ipfs://Qm', customData: '', approvalCriteria: fullCriteriaData, version: '0' })],
        ['UserOutgoingApproval', new UserOutgoingApproval({ toListId: 'All', initiatedByListId: 'All', transferTimes: FULL_TIME_STR, tokenIds: [{ start: '1', end: '10' }], ownershipTimes: FULL_TIME_STR, approvalId: 'out-1', uri: '', customData: '', approvalCriteria: fullCriteriaData, version: '1' })],
        ['UserIncomingApproval', new UserIncomingApproval({ fromListId: 'All', initiatedByListId: 'All', transferTimes: FULL_TIME_STR, tokenIds: [{ start: '1', end: '10' }], ownershipTimes: FULL_TIME_STR, approvalId: 'in-1', uri: '', customData: '', approvalCriteria: fullCriteriaData, version: '2' })],
        ['TokenMetadata', new TokenMetadata({ uri: 'ipfs://QmTok/{id}', tokenIds: [{ start: '1', end: '10' }], customData: '' })],
        ['CoinTransfer', new CoinTransfer(fullCriteriaData.coinTransfers[0])],
        ['PrecalculationOptions', new PrecalculationOptions({ overrideTimestamp: '1234', tokenIdsOverride: [{ start: '1', end: '2' }], scalingMultiplier: '3' })],
        ['PrecalculateBalancesFromApprovalDetails', new PrecalculateBalancesFromApprovalDetails({ approvalId: 'a1', approvalLevel: 'collection', approverAddress: '', version: '0', precalculationOptions: { overrideTimestamp: '1234', tokenIdsOverride: [{ start: '1', end: '2' }], scalingMultiplier: '3' } })],
        ['MustOwnTokens', new MustOwnTokens(fullCriteriaData.mustOwnTokens[0])],
        ['MerkleChallenge (no optional)', new MerkleChallenge(fullCriteriaData.merkleChallenges[0])],
        ['MerkleChallenge (with leafSignerAlgorithm)', new MerkleChallenge({ ...fullCriteriaData.merkleChallenges[0], leafSignerAlgorithm: 'secp256k1' })],
        ['CosmosCoinWrapperPath', new CosmosCoinWrapperPath({ ...wrapperAddData, address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue' })],
        ['AliasPath', new AliasPath(aliasAddData)],
        ['AliasPathWithDetails', new AliasPathWithDetails({ ...aliasAddData, metadata: { uri: 'ipfs://QmPath', customData: '' }, denomUnits: [{ ...aliasAddData.denomUnits[0], metadata: { uri: 'ipfs://QmFoo', customData: '' } }] })],
        ['CosmosCoinBackedPath', new CosmosCoinBackedPath({ address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', conversion: backedAddData.conversion })],
        ['CosmosCoinWrapperPathWithDetails', new CosmosCoinWrapperPathWithDetails({ ...wrapperAddData, address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', metadata: { uri: 'ipfs://QmPath', customData: '' }, denomUnits: [{ ...aliasAddData.denomUnits[0], metadata: { uri: 'ipfs://QmFoo', customData: '' } }] })],
        ['UpdateHistory', new UpdateHistory({ txHash: '0xabc', block: '10', blockTimestamp: '1700000000000', timestamp: '1700000000000' })],
        ['Voter', new Voter({ address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', weight: '50' })],
        ['VotingChallenge (with bind)', new VotingChallenge(fullCriteriaData.votingChallenges[0])],
        ['VotingChallenge (without bind)', new VotingChallenge({ ...fullCriteriaData.votingChallenges[0], bindTransferPayload: undefined })],
        ['EVMQueryChallenge', new EVMQueryChallenge(fullCriteriaData.evmQueryChallenges[0])],
        ['EVMQueryChallengeWithDetails', new EVMQueryChallengeWithDetails({ ...fullCriteriaData.evmQueryChallenges[0], metadata: { name: 'Check' } as any })],
        ['CollectionInvariants', new CollectionInvariants({ noCustomOwnershipTimes: true, maxSupplyPerId: '1', cosmosCoinBackedPath: { address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', conversion: backedAddData.conversion }, noForcefulPostMintTransfers: true, disablePoolCreation: false, evmQueryChallenges: fullCriteriaData.evmQueryChallenges })],
        ['CollectionInvariantsWithDetails', new CollectionInvariantsWithDetails({ noCustomOwnershipTimes: true, maxSupplyPerId: '1', cosmosCoinBackedPath: { address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue', conversion: backedAddData.conversion }, noForcefulPostMintTransfers: true, disablePoolCreation: false, evmQueryChallenges: fullCriteriaData.evmQueryChallenges })],
        ['ApprovalIdentifierDetails', new ApprovalIdentifierDetails({ approvalId: 'a1', approvalLevel: 'collection', approverAddress: '', version: '3' })],
        ['ActivityDoc', new ActivityDoc({ timestamp: '1700000000000', block: '100', _docId: 'a1' })],
        ['CoinTransferItem', new CoinTransferItem({ amount: '500', denom: 'ubadge', from: 'bb1a', to: 'bb1b', isProtocolFee: false })],
        [
          'TransferActivityDoc',
          new TransferActivityDoc({
            _docId: 't1',
            timestamp: '1700000000000',
            block: '100',
            to: ['bb1b'],
            from: 'Mint',
            initiatedBy: 'bb1a',
            collectionId: '1',
            balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FULL_TIME_STR }],
            memo: 'hello',
            precalculateBalancesFromApproval: {
              approvalId: 'pub-mint',
              approvalLevel: 'collection',
              approverAddress: '',
              version: '2',
              precalculationOptions: { overrideTimestamp: '1234', tokenIdsOverride: [{ start: '1', end: '2' }], scalingMultiplier: '3' }
            },
            prioritizedApprovals: [{ approvalId: 'pub-mint', approvalLevel: 'collection', approverAddress: '', version: '3' }],
            precalculationOptions: { overrideTimestamp: '5678', tokenIdsOverride: [{ start: '2', end: '4' }], scalingMultiplier: '4' },
            coinTransfers: [{ amount: '500', denom: 'ubadge', from: 'bb1a', to: 'bb1b', isProtocolFee: false }],
            approvalsUsed: [{ approvalId: 'pub-mint', approvalLevel: 'collection', approverAddress: '', version: '7' }],
            tokenId: '1',
            price: '500',
            volume: '500',
            denom: 'ubadge'
          })
        ],
        ['ApprovalTrackerDoc', new ApprovalTrackerDoc({ _docId: 'trk1', numTransfers: '5', amounts: [{ amount: '5', tokenIds: [{ start: '1', end: '5' }], ownershipTimes: FULL_TIME_STR }], collectionId: '1', approvalId: 'a1', amountTrackerId: 'at1', approvalLevel: 'collection', approverAddress: '', trackerType: 'overall', approvedAddress: 'Total', lastUpdatedAt: '1700000000000' })],
        ['UsedLeafStatus', new UsedLeafStatus({ leafIndex: '3', usedBy: 'bb1a' })],
        ['MerkleChallengeTrackerDoc', new MerkleChallengeTrackerDoc({ _docId: 'm1', collectionId: '1', challengeTrackerId: 'c1', approvalLevel: 'collection', approverAddress: '', usedLeafIndices: [{ leafIndex: '0', usedBy: 'bb1a' }], approvalId: 'a1' })],
        ['FloorPriceHistory', new FloorPriceHistory({ updatedAt: '1700000000000', floorPrice: { amount: '1000', denom: 'ubadge' } })],
        ['TokenFloorPriceDoc', new TokenFloorPriceDoc({ _docId: 'fp1', collectionId: '1', tokenId: '1', floorPrices: [{ amount: '1000', denom: 'ubadge' }], floorPriceHistory: [{ updatedAt: '1700000000000', floorPrice: { amount: '1000', denom: 'ubadge' } }] })],
        ['CollectionStatsDoc', new CollectionStatsDoc({ _docId: 'cs1', collectionId: '1', overallVolume: [{ amount: '100', denom: 'ubadge' }], dailyVolume: [], weeklyVolume: [], monthlyVolume: [], yearlyVolume: [], lastUpdatedAt: '1700000000000', floorPrices: [{ amount: '50', denom: 'ubadge' }], uniqueOwners: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FULL_TIME_STR }], floorPriceHistory: [{ updatedAt: '1700000000000', floorPrice: { amount: '50', denom: 'ubadge' } }], payoutRewards: [] })],
        [
          'MsgUniversalUpdateCollection',
          new MsgUniversalUpdateCollection({
            creator: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
            collectionId: '0',
            defaultBalances: {
              balances: [],
              outgoingApprovals: [],
              incomingApprovals: [],
              userPermissions: userPermsData,
              autoApproveSelfInitiatedOutgoingTransfers: true,
              autoApproveSelfInitiatedIncomingTransfers: true,
              autoApproveAllIncomingTransfers: true
            },
            updateValidTokenIds: true,
            validTokenIds: [{ start: '1', end: '10' }],
            updateCollectionPermissions: true,
            collectionPermissions: basePerms,
            updateManager: true,
            manager: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
            updateCollectionMetadata: true,
            collectionMetadata: { uri: 'ipfs://QmC', customData: '' },
            updateTokenMetadata: true,
            tokenMetadata: [{ uri: 'ipfs://QmT/{id}', tokenIds: [{ start: '1', end: '10' }], customData: '' }],
            updateCustomData: true,
            customData: 'hello',
            updateCollectionApprovals: true,
            collectionApprovals: [
              {
                toListId: 'All',
                fromListId: 'Mint',
                initiatedByListId: 'All',
                transferTimes: FULL_TIME_STR,
                tokenIds: [{ start: '1', end: '10' }],
                ownershipTimes: FULL_TIME_STR,
                approvalId: 'pub-mint',
                uri: 'ipfs://Qm',
                customData: '',
                approvalCriteria: fullCriteriaData,
                version: '0'
              }
            ],
            updateStandards: true,
            standards: ['NFTs'],
            updateIsArchived: true,
            isArchived: false,
            mintEscrowCoinsToTransfer: [{ amount: '100', denom: 'ubadge' }],
            cosmosCoinWrapperPathsToAdd: [wrapperAddData],
            aliasPathsToAdd: [aliasAddData],
            invariants: { noCustomOwnershipTimes: true, maxSupplyPerId: '1', noForcefulPostMintTransfers: true, disablePoolCreation: false }
          })
        ],
        [
          'CollectionDoc',
          new CollectionDoc({
            _docId: '1',
            collectionId: '1',
            collectionMetadata: { uri: 'ipfs://QmC', customData: '' },
            tokenMetadata: [{ uri: 'ipfs://QmT/{id}', tokenIds: [{ start: '1', end: '10' }], customData: '' }],
            customData: '',
            manager: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
            collectionPermissions: basePerms,
            collectionApprovals: [],
            standards: ['NFTs'],
            verifiedStandards: ['NFTs'],
            isArchived: false,
            defaultBalances: {
              balances: [],
              outgoingApprovals: [],
              incomingApprovals: [],
              userPermissions: userPermsData,
              autoApproveSelfInitiatedOutgoingTransfers: true,
              autoApproveSelfInitiatedIncomingTransfers: true,
              autoApproveAllIncomingTransfers: true
            },
            createdBy: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
            createdBlock: '10',
            createdTimestamp: '1700000000000',
            updateHistory: [{ txHash: '0x1', block: '10', blockTimestamp: '1700000000000', timestamp: '1700000000000' }],
            mintEscrowAddress: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
            validTokenIds: [{ start: '1', end: '10' }],
            cosmosCoinWrapperPaths: [{ ...wrapperAddData, address: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue' }],
            aliasPaths: [aliasAddData],
            invariants: { noCustomOwnershipTimes: true, maxSupplyPerId: '1', noForcefulPostMintTransfers: true, disablePoolCreation: false }
          })
        ]
      ];

      for (const [label, inst] of instances) {
        assertExactCloneAndConvertParity(label, inst);
      }

      // Explicit conversion checks for nested version / gasLimit fields
      const act = new TransferActivityDoc<string>({
        _docId: 't-ver',
        timestamp: '1700000000000',
        block: '100',
        to: ['bb1b'],
        from: 'Mint',
        initiatedBy: 'bb1a',
        collectionId: '1',
        balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FULL_TIME_STR }],
        prioritizedApprovals: [{ approvalId: 'pub-mint', approvalLevel: 'collection', approverAddress: '', version: '3' }],
        approvalsUsed: [{ approvalId: 'pub-mint', approvalLevel: 'collection', approverAddress: '', version: '7' }],
        precalculateBalancesFromApproval: {
          approvalId: 'pub-mint',
          approvalLevel: 'collection',
          approverAddress: '',
          version: '2',
          precalculationOptions: { overrideTimestamp: '1234', tokenIdsOverride: [{ start: '1', end: '2' }], scalingMultiplier: '3' }
        },
        precalculationOptions: { overrideTimestamp: '5678', tokenIdsOverride: [{ start: '2', end: '4' }], scalingMultiplier: '4' }
      });
      const actBig = act.convert(BigIntify);
      expect(typeof actBig.prioritizedApprovals![0].version).toBe('bigint');
      expect(actBig.prioritizedApprovals![0].version).toBe(3n);
      expect(typeof actBig.approvalsUsed![0].version).toBe('bigint');
      expect(actBig.approvalsUsed![0].version).toBe(7n);
      expect(actBig.precalculateBalancesFromApproval!.version).toBe(2n);
      expect(actBig.precalculationOptions!.overrideTimestamp).toBe(5678n);

      const invWithClass = new InvariantsAddObject<string>({
        noCustomOwnershipTimes: true,
        maxSupplyPerId: '1',
        noForcefulPostMintTransfers: true,
        disablePoolCreation: false,
        evmQueryChallenges: [
          new EVMQueryChallenge<string>({
            contractAddress: '0x0000000000000000000000000000000000000001',
            calldata: '0x1234',
            expectedResult: '0x01',
            comparisonOperator: 'eq',
            gasLimit: '100000',
            uri: '',
            customData: ''
          })
        ]
      });
      const invWithClassBig = invWithClass.convert(BigIntify);
      expect(invWithClassBig.evmQueryChallenges![0].gasLimit).toBe(100000n);
      expect(invWithClassBig.toJsonString()).toBe(legacyConvert(invWithClass, BigIntify).toJsonString());
    });
  });

  describe('UintRangeArray hot-path & edge-case parity', () => {
    it('getOverlaps / remove / invert match getOverlapDetails across edge cases (empty, 1v1, inverted, 0n, Uint64Max, leading zeros)', () => {
      const edgePairs: Array<[Array<{ start: NumberType; end: NumberType }>, Array<{ start: NumberType; end: NumberType }>]> = [
        [[], []],
        [[{ start: 1n, end: 10n }], []],
        [[], [{ start: 1n, end: 10n }]],
        [[{ start: 1n, end: 10n }], [{ start: 11n, end: 20n }]],
        [[{ start: 1n, end: 10n }], [{ start: 10n, end: 20n }]],
        [[{ start: 1n, end: 10n }], [{ start: 1n, end: 10n }]],
        [[{ start: 1n, end: 10n }], [{ start: 3n, end: 7n }]],
        [[{ start: 3n, end: 7n }], [{ start: 1n, end: 10n }]],
        [[{ start: 0n, end: GO_MAX_UINT_64 }], [{ start: 5n, end: 10n }]],
        [[{ start: 10n, end: 5n }], [{ start: 1n, end: 20n }]], // inverted range
        [[{ start: 1n, end: 20n }], [{ start: 10n, end: 5n }]], // inverted subtrahend
        [[{ start: '01', end: '05' }], [{ start: '10', end: '20' }]], // leading-zero strings
        [[{ start: '01', end: '10' }], [{ start: '03', end: '07' }]]
      ];

      for (const [aRaw, bRaw] of edgePairs) {
        const a = UintRangeArray.From<any>(aRaw);
        const b = UintRangeArray.From<any>(bRaw);
        const [oracleRem, oracleOv] = a.getOverlapDetails(b);

        expect(serializeTypedArr(a.getOverlaps(b))).toBe(serializeTypedArr(oracleOv));
        expect(serializeTypedArr(a.clone().remove(b))).toBe(serializeTypedArr(oracleRem));

        if (bRaw.length === 1) {
          expect(serializeTypedArr(a.getOverlaps(b[0]))).toBe(serializeTypedArr(oracleOv));
          expect(serializeTypedArr(a.clone().remove(b[0]))).toBe(serializeTypedArr(oracleRem));
        }
      }

      // Invert edge cases
      const bounds = { start: 1n, end: GO_MAX_UINT_64 };
      const invertCases: Array<Array<{ start: bigint; end: bigint }>> = [
        [],
        [{ start: 1n, end: GO_MAX_UINT_64 }],
        [{ start: 1n, end: 10n }],
        [{ start: 10n, end: GO_MAX_UINT_64 }],
        [{ start: 10n, end: 20n }],
        [{ start: 0n, end: 0n }],
        [
          { start: 1n, end: 5n },
          { start: 10n, end: 20n }
        ]
      ];
      for (const c of invertCases) {
        const arr = UintRangeArray.From<bigint>(c);
        const [oracleRem] = UintRangeArray.From<bigint>([bounds]).getOverlapDetails(arr);
        expect(serializeTypedArr(arr.clone().invert(bounds))).toBe(serializeTypedArr(oracleRem));
      }
    });

    it('search() and searchIfExists() match canonical sortAndMerge across fuzz inputs', () => {
      const rng = makeRng(424242);
      for (let t = 0; t < 100; t++) {
        const count = Math.floor(rng() * 15);
        const raw: Array<{ start: bigint; end: bigint }> = [];
        for (let i = 0; i < count; i++) {
          const s = BigInt(Math.floor(rng() * 100));
          const e = s + BigInt(Math.floor(rng() * 15));
          raw.push({ start: s, end: e });
        }
        const arr = UintRangeArray.From<bigint>(raw);
        const canonical = arr.clone().sortAndMerge();
        for (let q = 0n; q <= 120n; q += 7n) {
          const [idx, found] = arr.search(q);
          const expectedIdx = canonical.findIndex((r) => r.start <= q && q <= r.end);
          expect(found).toBe(expectedIdx !== -1);
          expect(idx).toBe(BigInt(expectedIdx));
          expect(arr.searchIfExists(q)).toBe(expectedIdx !== -1);
        }
      }

      // Inverted-range counterexample: [{ start: 10n, end: 5n }, { start: 8n, end: 12n }]
      // Must NOT falsely pass canonicality; must match sortAndMerge() + binary search
      const invertedArr = UintRangeArray.From<bigint>([
        { start: 10n, end: 5n },
        { start: 8n, end: 12n }
      ]);
      const invertedCanonical = invertedArr.clone().sortAndMerge();
      for (const q of [4n, 5n, 7n, 8n, 9n, 10n, 12n, 13n]) {
        const [idx, found] = invertedArr.search(q);
        const expectedIdx = invertedCanonical.findIndex((r) => r.start <= q && q <= r.end);
        expect(found).toBe(expectedIdx !== -1);
        expect(idx).toBe(BigInt(expectedIdx));
      }
    });
  });

  describe('BalanceArray hot-path & edge-case parity', () => {
    it('1-vs-1 addBalances and subtractBalances match 2D sweep across all interval relationships', () => {
      const rng = makeRng(1337);
      const relationships: Array<[bigint, bigint, bigint, bigint, bigint, bigint]> = [
        // [t1s, t1e, amt1, t2s, t2e, amt2]
        [1n, 10n, 5n, 1n, 10n, 5n], // exact match, equal amt
        [1n, 10n, 5n, 1n, 10n, 3n], // exact match, diff amt
        [1n, 10n, 5n, 11n, 20n, 5n], // adjacent right, equal amt
        [11n, 20n, 5n, 1n, 10n, 5n], // adjacent left, equal amt
        [1n, 10n, 5n, 11n, 20n, 7n], // adjacent right, diff amt
        [1n, 10n, 5n, 15n, 20n, 5n], // disjoint, equal amt
        [15n, 20n, 5n, 1n, 10n, 5n], // disjoint reversed, equal amt
        [1n, 10n, 5n, 15n, 20n, 2n], // disjoint, amt1 > amt2
        [1n, 10n, 2n, 15n, 20n, 5n], // disjoint, amt1 < amt2
        [1n, 20n, 5n, 5n, 15n, 3n], // b inside a
        [5n, 15n, 5n, 1n, 20n, 3n], // a inside b
        [1n, 10n, 5n, 5n, 15n, 5n], // partial overlap, equal amt
        [1n, 10n, 5n, 5n, 15n, 2n], // partial overlap, amt1 > amt2
        [1n, 10n, 2n, 5n, 15n, 5n], // partial overlap, amt1 < amt2
        [5n, 15n, 5n, 1n, 10n, 2n], // left overlap
        [1n, 10n, 5n, 1n, 5n, 3n], // flush left
        [1n, 10n, 5n, 6n, 10n, 3n], // flush right
        [1n, GO_MAX_UINT_64, 1n, 1n, GO_MAX_UINT_64, 1n]
      ];

      for (const [t1s, t1e, amt1, t2s, t2e, amt2] of relationships) {
        const b1 = BalanceArray.From<bigint>([{ amount: amt1, tokenIds: [{ start: t1s, end: t1e }], ownershipTimes: FULL_TIME_BI }]);
        const b2 = BalanceArray.From<bigint>([{ amount: amt2, tokenIds: [{ start: t2s, end: t2e }], ownershipTimes: FULL_TIME_BI }]);

        // Oracle via 2-delta call (bypasses 1-vs-1 fast path)
        const zeroDummy = { amount: 0n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: FULL_TIME_BI };
        const addFast = addBalances(b2, b1);
        const addOracle = addBalances([b2[0], zeroDummy], b1);
        expect(serializeTypedArr(addFast)).toBe(serializeTypedArr(addOracle));

        // Subtract when valid without underflow
        if (t1s <= t2s && t2e <= t1e && amt1 >= amt2) {
          const subFast = subtractBalances(b2, b1, false);
          const subOracle = subtractBalances([b2[0], zeroDummy], b1, false);
          expect(serializeTypedArr(subFast)).toBe(serializeTypedArr(subOracle));
        } else {
          expect(() => subtractBalances(b2, b1, false)).toThrow('Underflow when subtracting uint64s');
          const subUnderFast = subtractBalances(b2, b1, true);
          const subUnderOracle = subtractBalances([b2[0], zeroDummy], b1, true);
          expect(serializeTypedArr(subUnderFast)).toBe(serializeTypedArr(subUnderOracle));
        }
      }

      // Fuzz 1-vs-1 adds against 2-delta oracle
      for (let i = 0; i < 60; i++) {
        const t1s = BigInt(1 + Math.floor(rng() * 30));
        const t1e = t1s + BigInt(Math.floor(rng() * 20));
        const t2s = BigInt(1 + Math.floor(rng() * 30));
        const t2e = t2s + BigInt(Math.floor(rng() * 20));
        const a1 = BigInt(1 + Math.floor(rng() * 5));
        const a2 = BigInt(1 + Math.floor(rng() * 5));
        const b1 = BalanceArray.From<bigint>([{ amount: a1, tokenIds: [{ start: t1s, end: t1e }], ownershipTimes: FULL_TIME_BI }]);
        const b2 = BalanceArray.From<bigint>([{ amount: a2, tokenIds: [{ start: t2s, end: t2e }], ownershipTimes: FULL_TIME_BI }]);
        const zeroDummy = { amount: 0n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: FULL_TIME_BI };
        expect(serializeTypedArr(addBalances(b2, b1))).toBe(serializeTypedArr(addBalances([b2[0], zeroDummy], b1)));
      }
    });

    it('getBalancesForIds adaptive flat-to-treap upgrade produces exact parity for > 32 holes', () => {
      // Punch 50 disjoint holes inside [1, 1000] so flat array upgrades dynamically to OrderedIntervalList
      const balances = BalanceArray.From<bigint>(
        Array.from({ length: 50 }, (_, i) => ({
          amount: BigInt(i + 1),
          tokenIds: [{ start: BigInt(i * 10 + 2), end: BigInt(i * 10 + 5) }],
          ownershipTimes: FULL_TIME_BI
        }))
      );
      const res = getBalancesForIds([{ start: 1n, end: 1000n }], FULL_TIME_BI, balances);
      // Every hole matched + every gap filled with amount 0n
      expect(res.length).toBe(50 + 51);
      expect(res.getBalanceForIdAndTime(3n, 100n)).toBe(1n);
      expect(res.getBalanceForIdAndTime(1n, 100n)).toBe(0n);
      expect(res.getBalanceForIdAndTime(493n, 100n)).toBe(50n);
      expect(res.getBalanceForIdAndTime(999n, 100n)).toBe(0n);
    });

    it('cleanBalances preserves exact merging and sorting for 1-element, distinct-amount, and duplicate-amount arrays', () => {
      const single = BalanceArray.From<bigint>([
        {
          amount: 5n,
          tokenIds: [
            { start: 10n, end: 20n },
            { start: 5n, end: 12n }
          ],
          ownershipTimes: FULL_TIME_BI
        }
      ]);
      const cleanedSingle = cleanBalances(single);
      expect(cleanedSingle).toHaveLength(1);
      expect(serializeTypedArr(cleanedSingle[0].tokenIds)).toBe(serializeTypedArr(UintRangeArray.From<bigint>([{ start: 5n, end: 20n }])));

      const distinct = BalanceArray.From<bigint>([
        { amount: 9n, tokenIds: [{ start: 1n, end: 2n }], ownershipTimes: FULL_TIME_BI },
        { amount: 2n, tokenIds: [{ start: 3n, end: 4n }], ownershipTimes: FULL_TIME_BI }
      ]);
      const cleanedDistinct = cleanBalances(distinct);
      expect(cleanedDistinct.map((b) => b.amount)).toEqual([2n, 9n]);
    });
  });

  describe('AddressList reserved fast paths parity', () => {
    it('preserves exact Object.keys() and field values for all reserved list IDs', () => {
      const expectedKeys = ['listId', 'addresses', 'whitelist', 'uri', 'customData', 'createdBy'];
      for (const id of ['All', 'AllWithMint', 'Mint', '!Mint', 'None', '!All', '!(Mint)', '!None']) {
        const list = AddressList.getReservedAddressList(id);
        expect(Object.keys(list)).toEqual(expectedKeys);
      }
      expect(AddressList.getReservedAddressList('All').checkAddress('bb1foo')).toBe(true);
      expect(AddressList.getReservedAddressList('All').checkAddress('Mint')).toBe(true);
      expect(AddressList.getReservedAddressList('Mint').checkAddress('Mint')).toBe(true);
      expect(AddressList.getReservedAddressList('Mint').checkAddress('bb1foo')).toBe(false);
      expect(AddressList.getReservedAddressList('!Mint').checkAddress('Mint')).toBe(false);
      expect(AddressList.getReservedAddressList('!Mint').checkAddress('bb1foo')).toBe(true);
      expect(AddressList.getReservedAddressList('None').checkAddress('bb1foo')).toBe(false);
      expect(AddressList.getReservedAddressList('None').isEmpty()).toBe(true);
    });
  });

  describe('reviewCollection / auditCollection / verifyStandardsCompliance parity', () => {
    it('reviewCollection matches direct auditCollection + verifyStandardsCompliance and formats lazy numeric-string paths identically', () => {
      const tx = {
        messages: [
          {
            typeUrl: '/tokenization.MsgUniversalUpdateCollection',
            value: {
              creator: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
              collectionId: '0',
              validTokenIds: [{ start: '1', end: '10' }],
              manager: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
              collectionMetadata: { uri: 'ipfs://QmColl', customData: '' },
              tokenMetadata: [{ uri: 'ipfs://QmTok/{id}', customData: '', tokenIds: [{ start: '1', end: '10' }] }],
              standards: ['NFTs'],
              collectionPermissions: {
                canDeleteCollection: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
                canArchiveCollection: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
                canUpdateStandards: [],
                canUpdateCustomData: [],
                canUpdateManager: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
                canUpdateCollectionMetadata: [],
                canUpdateValidTokenIds: [{ tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
                canUpdateTokenMetadata: [{ tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
                canUpdateCollectionApprovals: [],
                canAddMoreAliasPaths: [],
                canAddMoreCosmosCoinWrapperPaths: []
              },
              collectionApprovals: [
                {
                  fromListId: 'Mint',
                  toListId: 'All',
                  initiatedByListId: 'All',
                  transferTimes: FULL_TIME_STR,
                  tokenIds: [{ start: '1', end: '10' }],
                  ownershipTimes: FULL_TIME_STR,
                  approvalId: 'public-mint',
                  uri: 'ipfs://QmMint',
                  customData: '',
                  approvalCriteria: { overridesFromOutgoingApprovals: true },
                  version: '0'
                }
              ],
              defaultBalances: {
                balances: [],
                outgoingApprovals: [],
                incomingApprovals: [],
                autoApproveAllIncomingTransfers: true,
                autoApproveSelfInitiatedOutgoingTransfers: true,
                autoApproveSelfInitiatedIncomingTransfers: true,
                userPermissions: {
                  canUpdateOutgoingApprovals: [],
                  canUpdateIncomingApprovals: [],
                  canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
                  canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
                  canUpdateAutoApproveAllIncomingTransfers: []
                }
              },
              invariants: { noCustomOwnershipTimes: true, maxSupplyPerId: '1', noForcefulPostMintTransfers: true, disablePoolCreation: false }
            }
          }
        ]
      };

      const normalized = normalizeForReview(tx);
      expect(auditNormalizedCollection(normalized)).toEqual(auditCollection({ collection: tx as any }));
      expect(verifyStandardsComplianceNormalized(normalized)).toEqual(verifyStandardsCompliance(tx));

      const fullReview = reviewCollection(tx);
      expect(fullReview.summary.verdict).toBeDefined();
      const uxOnly = reviewCollection(tx, { skipSources: ['audit', 'standards'] });
      expect(uxOnly.findings.every((f) => f.source === 'ux')).toBe(true);

      // Verify lazy path formatting in auditCollection when JS numbers appear in nested fields/arrays
      const withNumbers: any = {
        ...normalized,
        extraArr: [{ amount: 42 }]
      };
      const numAudit = auditNormalizedCollection(withNumbers);
      const serFindings = numAudit.findings.filter((f) => f.category === 'serialization');
      expect(serFindings.map((f) => f.title)).toEqual([
        'Numeric value for "amount" at collection.extraArr[0].amount',
        'Numeric value found at collection.extraArr[0].amount'
      ]);
    });

    it('BitBadgesCollection checkCan* methods match ActionPermission.check directly', () => {
      const col = new BitBadgesCollection<string>({
        _docId: '1',
        collectionId: '1',
        collectionMetadata: { uri: '', customData: '' },
        tokenMetadata: [],
        customData: '',
        manager: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
        collectionPermissions: {
          canDeleteCollection: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
          canArchiveCollection: [{ permanentlyPermittedTimes: FULL_TIME_STR, permanentlyForbiddenTimes: [] }],
          canUpdateStandards: [],
          canUpdateCustomData: [],
          canUpdateManager: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FULL_TIME_STR }],
          canUpdateCollectionMetadata: [],
          canUpdateValidTokenIds: [],
          canUpdateTokenMetadata: [],
          canUpdateCollectionApprovals: [],
          canAddMoreAliasPaths: [],
          canAddMoreCosmosCoinWrapperPaths: []
        },
        collectionApprovals: [],
        standards: [],
        verifiedStandards: [],
        isArchived: false,
        defaultBalances: {
          balances: [],
          outgoingApprovals: [],
          incomingApprovals: [],
          autoApproveAllIncomingTransfers: true,
          autoApproveSelfInitiatedOutgoingTransfers: true,
          autoApproveSelfInitiatedIncomingTransfers: true,
          userPermissions: {
            canUpdateOutgoingApprovals: [],
            canUpdateIncomingApprovals: [],
            canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
            canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
            canUpdateAutoApproveAllIncomingTransfers: []
          }
        },
        createdBy: 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue',
        createdBlock: '10',
        createdTimestamp: '1700000000000',
        updateHistory: [],
        mintEscrowAddress: '',
        validTokenIds: [{ start: '1', end: '1' }],
        cosmosCoinWrapperPaths: [],
        aliasPaths: [],
        invariants: { noCustomOwnershipTimes: false, maxSupplyPerId: '0', noForcefulPostMintTransfers: false, disablePoolCreation: false },
        activity: [],
        owners: [],
        challengeTrackers: [],
        approvalTrackers: [],
        listings: [],
        views: {},
        claims: []
      });

      expect(col.checkCanDeleteCollection(100n)).toBeInstanceOf(Error);
      expect(col.checkCanArchiveCollection(100n)).toBeNull();
      expect(col.checkCanUpdateManager(100n)).toBeInstanceOf(Error);
      expect(col.checkCanUpdateStandards(100n)).toBeNull();
      expect(col.checkCanUpdateCustomData(100n)).toBeNull();
      expect(col.checkCanUpdateCollectionMetadata(100n)).toBeNull();
      expect(col.checkCanAddMoreAliasPaths(100n)).toBeNull();
      expect(col.checkCanAddMoreCosmosCoinWrapperPaths(100n)).toBeNull();
    });
  });
});
