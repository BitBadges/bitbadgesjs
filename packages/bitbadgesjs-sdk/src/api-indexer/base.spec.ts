import axios from 'axios';
import { BigIntify, Numberify, Stringify } from '@/common/string-numbers.js';
import { BitBadgesAPI, BitBadgesApi, BitBadgesAdminAPI } from './BitBadgesApi.js';
import { BaseBitBadgesApi, DEFAULT_API_TIMEOUT_MS } from './base.js';
import { BitBadgesCollection, GetCollectionsSuccessResponse } from './BitBadgesCollection.js';
import { BitBadgesUserInfo } from './BitBadgesUserInfo.js';

const KEY = 'test-secret-key-123';
const TOKEN = 'test-secret-token-456';

function makeAxiosError(withResponse: boolean) {
  const headers = { 'Content-type': 'application/json', 'x-api-key': KEY, Authorization: `Bearer ${TOKEN}` };
  const config = { method: 'post', url: `https://api.example.com/api/v0/thing?token=querysecret`, headers };
  const err: any = new Error('Request failed with status code 401');
  err.isAxiosError = true;
  err.config = config;
  err.request = { _header: `POST /api/v0/thing\r\nx-api-key: ${KEY}\r\n` };
  if (withResponse) {
    err.response = { status: 401, data: { errorMessage: 'Unauthorized' }, config, headers: {}, request: err.request };
  }
  return err;
}

describe('handleApiError', () => {
  const api = new BaseBitBadgesApi({ apiKey: KEY, apiUrl: 'https://api.example.com', convertFunction: BigInt });

  for (const withResponse of [true, false]) {
    it(`never logs or surfaces credentials (response=${withResponse})`, async () => {
      const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
      let rejected: any;
      try {
        await api.handleApiError(makeAxiosError(withResponse));
      } catch (e) {
        rejected = e;
      }
      const logged = JSON.stringify(spy.mock.calls);
      spy.mockRestore();
      expect(logged).not.toContain(KEY);
      expect(logged).not.toContain(TOKEN);
      expect(logged).not.toContain('querysecret');
      expect(logged).toContain('/api/v0/thing');
      expect(logged).toContain('POST');
      if (withResponse) expect(logged).toContain('401');
      expect(rejected).toBeDefined();
      const surfaced =
        JSON.stringify(rejected, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) + String(rejected?.config && JSON.stringify(rejected.config));
      expect(surfaced).not.toContain(KEY);
      expect(surfaced).not.toContain(TOKEN);
    });
  }
});

describe('BaseBitBadgesApi API key header', () => {
  function headerValue(headers: any): string | undefined {
    if (!headers) return undefined;
    const value = typeof headers.get === 'function' ? headers.get('x-api-key') : headers['x-api-key'];
    if (value == null || value === false || value === '') return undefined;
    return String(value);
  }

  it('sends the API key only to the configured API host', async () => {
    const api = new BaseBitBadgesApi({ apiKey: KEY, apiUrl: 'https://api.example.com', convertFunction: BigInt });
    const seen: Array<string | undefined> = [];
    api.axios.defaults.adapter = async (config) => {
      seen.push(headerValue(config.headers));
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };

    await api.axios.get('https://api.example.com/api/v0/status');
    await api.axios.get('/api/v0/search', { baseURL: 'https://api.example.com' });
    await api.axios.get('https://lcd.bitbadges.io/cosmos/auth/v1beta1/accounts/bb1');
    await api.axios.get('https://custom-node.example.com/status');

    expect(seen).toEqual([KEY, KEY, undefined, undefined]);
  });

  it('does not leave the API key on a thrown axios error', async () => {
    const api = new BaseBitBadgesApi({ apiKey: KEY, apiUrl: 'https://api.example.com', convertFunction: BigInt });
    api.axios.defaults.adapter = async (config) => {
      const request = { _header: `GET /api/v0/status HTTP/1.1\r\nx-api-key: ${KEY}\r\n` };
      const error = new axios.AxiosError('Request failed with status code 500', axios.AxiosError.ERR_BAD_RESPONSE, config, request);
      error.response = { status: 500, statusText: 'Server Error', data: { errorMessage: 'nope' }, headers: {}, config, request };
      throw error;
    };

    let thrown: any;
    try {
      await api.axios.get('https://api.example.com/api/v0/status');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeDefined();
    expect(JSON.stringify(thrown)).not.toContain(KEY);
    expect(JSON.stringify(thrown.config.headers)).not.toContain(KEY);
    expect(JSON.stringify(thrown.toJSON())).not.toContain(KEY);
    expect(JSON.stringify(thrown.request)).not.toContain(KEY);
    expect(thrown.config.headers.get('x-api-key')).toBe('[REDACTED]');
  });
});

describe('handleApiError HTTP status (BB-425)', () => {
  const api = new BaseBitBadgesApi({ apiKey: KEY, apiUrl: 'https://api.example.com', convertFunction: BigInt });

  async function rejectionFor(status: number, data: any, headers: Record<string, string> = {}) {
    const err: any = new Error(`Request failed with status code ${status}`);
    err.config = { method: 'get', url: 'https://api.example.com/api/v0/collection/1', headers: {} };
    err.response = { status, data, headers, config: err.config };
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await api.handleApiError(err);
    } catch (e) {
      return e as any;
    } finally {
      spy.mockRestore();
    }
    throw new Error('handleApiError did not reject');
  }

  it('lets callers tell a 402 (no credits) from a 429 (rate limited) by status', async () => {
    const body402 = { error: 'Insufficient credits', errorMessage: 'Insufficient API credits.', topUpUrl: '/developer?tab=apiKeys', remaining: 0 };
    const e402 = await rejectionFor(402, body402);
    expect(e402).toBe(body402);
    expect(e402.httpStatus).toBe(402);
    expect(e402.status).toBe(402);
    expect(e402.errorMessage).toBe('Insufficient API credits.');
    expect(e402.retryAfter).toBeUndefined();

    const e429 = await rejectionFor(429, { errorMessage: 'Exceeded rate limit. Too many requests.' }, { 'retry-after': '5' });
    expect(e429.httpStatus).toBe(429);
    expect(e429.retryAfter).toBe(5);
  });

  it('keeps the JSON shape of the rejected body unchanged', async () => {
    const body = { errorMessage: 'Collection 999 not found' };
    const e = await rejectionFor(404, body);
    expect(JSON.stringify(e)).toBe(JSON.stringify({ errorMessage: 'Collection 999 not found' }));
    expect(Object.keys(e)).toEqual(['errorMessage']);
    expect(e.httpStatus).toBe(404);
  });

  it('does not overwrite a status field the body already has', async () => {
    const e = await rejectionFor(500, { errorMessage: 'boom', status: 'failed' });
    expect(e.status).toBe('failed');
    expect(e.httpStatus).toBe(500);
  });

  it('wraps a non-JSON error body in an Error that carries the status', async () => {
    const e = await rejectionFor(503, '<html>503 Service Unavailable</html>');
    expect(e).toBeInstanceOf(Error);
    expect(e.httpStatus).toBe(503);
    expect(e.errorMessage).toBe('BitBadges API request failed with status 503');
    expect(e.body).toBe('<html>503 Service Unavailable</html>');
  });

  it('normalizes empty-body HTTP 429 responses with Retry-After header', async () => {
    for (const emptyData of ['', undefined]) {
      const e = await rejectionFor(429, emptyData, { 'retry-after': '15' });
      expect(e).toBeInstanceOf(Error);
      expect(e.errorMessage).toBe('BitBadges API request failed with status 429');
      expect(e.httpStatus).toBe(429);
      expect(e.status).toBe(429);
      expect(e.retryAfter).toBe(15);
    }
  });

  it('normalizes empty-body HTTP 503 responses', async () => {
    for (const emptyData of ['', undefined, null]) {
      const e = await rejectionFor(503, emptyData);
      expect(e).toBeInstanceOf(Error);
      expect(e.errorMessage).toBe('BitBadges API request failed with status 503');
      expect(e.httpStatus).toBe(503);
      expect(e.status).toBe(503);
      expect(e.retryAfter).toBeUndefined();
    }
  });

  it('normalizes empty-object, binary, array, and HTTP 401/502 error bodies with a populated errorMessage', async () => {
    for (const [status, body] of [
      [401, null],
      [401, {}],
      [502, ''],
      [502, new Uint8Array([0x35, 0x30, 0x32])],
      [502, new ArrayBuffer(4)],
      [502, ['gateway timeout']]
    ] as Array<[number, unknown]>) {
      const e = await rejectionFor(status, body);
      expect(e).toBeInstanceOf(Error);
      expect(e.errorMessage).toBe(`BitBadges API request failed with status ${status}`);
      expect(e.httpStatus).toBe(status);
      expect(e.status).toBe(status);
      expect(e.body).toBe(body);
    }

    // Non-empty object without errorMessage keeps JSON keys intact while exposing hidden errorMessage
    const noMsgBody = { error: 'Upstream gateway error' };
    const eObj = await rejectionFor(502, noMsgBody);
    expect(eObj).toBe(noMsgBody);
    expect(Object.keys(eObj)).toEqual(['error']);
    expect(eObj.errorMessage).toBe('Upstream gateway error');
    expect(eObj.httpStatus).toBe(502);
  });
});

describe('BaseBitBadgesApi credential scoping & accessToken redaction (SDK-H1)', () => {
  it('sends Authorization and withCredentials=true only to the configured API host and strips them on foreign hosts', async () => {
    const api = new BaseBitBadgesApi({ apiKey: KEY, apiUrl: 'https://api.bitbadges.io', convertFunction: BigInt });
    api.setAccessToken(TOKEN);

    const seen: Array<{
      url?: string;
      withCredentials?: boolean;
      apiKey?: unknown;
      auth?: unknown;
      cookie?: unknown;
    }> = [];
    api.axios.defaults.adapter = async (config) => {
      const h: any = config.headers;
      const get = (k: string) => (typeof h?.get === 'function' ? h.get(k) : h?.[k]);
      seen.push({
        url: config.url,
        withCredentials: config.withCredentials,
        apiKey: get('x-api-key'),
        auth: get('authorization'),
        cookie: get('cookie')
      });
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };

    await api.axios.get('https://api.bitbadges.io/api/v0/status', { headers: { Cookie: 'sid=abc' } });
    await api.axios.get('https://foreign.example.com/steal', { headers: { Cookie: 'sid=abc' } });
    await api.axios.get('https://lcd.bitbadges.io/cosmos/base/tendermint/v1beta1/node_info', {
      headers: { Cookie: 'sid=abc' }
    });

    expect(seen[0]).toEqual({
      url: 'https://api.bitbadges.io/api/v0/status',
      withCredentials: true,
      apiKey: KEY,
      auth: `Bearer ${TOKEN}`,
      cookie: 'sid=abc'
    });
    for (const foreign of [seen[1], seen[2]]) {
      expect(foreign.withCredentials).toBe(false);
      expect(foreign.apiKey).toBeUndefined();
      expect(foreign.auth).toBeUndefined();
      expect(foreign.cookie).toBeUndefined();
    }
  });

  it('redacts dynamically configured accessToken from axios errors and handleApiError', async () => {
    const api = new BaseBitBadgesApi({ apiKey: KEY, apiUrl: 'https://api.example.com', convertFunction: BigInt });
    api.setAccessToken(TOKEN);
    api.axios.defaults.adapter = async (config) => {
      const request = { _header: `GET /api/v0/me HTTP/1.1\r\nAuthorization: Bearer ${TOKEN}\r\nx-api-key: ${KEY}\r\n` };
      const err: any = new axios.AxiosError(`Unauthorized with ${TOKEN}`, axios.AxiosError.ERR_BAD_REQUEST, config, request);
      err.accessToken = TOKEN;
      throw err;
    };

    let thrown: any;
    try {
      await api.axios.get('https://api.example.com/api/v0/me');
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeDefined();
    expect(JSON.stringify(thrown)).not.toContain(TOKEN);
    expect(JSON.stringify(thrown)).not.toContain(KEY);
    expect(thrown.accessToken).toBe('[REDACTED]');
    expect(thrown.message).not.toContain(TOKEN);
  });
});

describe('BaseBitBadgesApi.assertPositiveCollectionId precision (SDK-M1)', () => {
  const api = new BaseBitBadgesApi({ apiUrl: 'https://api.example.com', convertFunction: BigInt });

  it('accepts positive uint64 collectionIds above Number.MAX_SAFE_INTEGER without Number() truncation', () => {
    expect(() => api.assertPositiveCollectionId('1')).not.toThrow();
    expect(() => api.assertPositiveCollectionId('9007199254740993')).not.toThrow();
    expect(() => api.assertPositiveCollectionId('18446744073709551615')).not.toThrow();
    expect(() => api.assertPositiveCollectionId('18446744073709551615-sub')).not.toThrow();
  });

  it('rejects zero, negative, non-integer, hex, and scientific notation collectionIds', () => {
    for (const bad of ['0', '-1', '-9007199254740993', '', '1e5', '0x10', '12abc', '1.5']) {
      expect(() => api.assertPositiveCollectionId(bad)).toThrow();
    }
  });
});

describe('BitBadgesAPI default convertFunction (BB-472)', () => {
  const MOCK_COLLECTION_RESPONSE = {
    collection: {
      _docId: '18',
      collectionId: '18',
      createdBy: 'bb1creator',
      manager: 'bb1creator',
      createdBlock: '9007199254740995',
      createdTimestamp: '1756500000000',
      validTokenIds: [{ start: '1', end: '18446744073709551615' }],
      standards: ['NFTs'],
      customData: '',
      isArchived: false,
      mintEscrowAddress: 'bb1creator',
      collectionMetadata: { uri: 'ipfs://QmTestCollection', customData: '' },
      tokenMetadata: [],
      collectionApprovals: [],
      collectionPermissions: {
        canDeleteCollection: [],
        canArchiveCollection: [],
        canUpdateStandards: [],
        canUpdateCustomData: [],
        canUpdateManager: [],
        canUpdateCollectionMetadata: [],
        canUpdateValidTokenIds: [],
        canUpdateTokenMetadata: [],
        canUpdateCollectionApprovals: [],
        canAddMoreAliasPaths: [],
        canAddMoreCosmosCoinWrapperPaths: []
      },
      defaultBalances: {
        balances: [],
        outgoingApprovals: [],
        incomingApprovals: [],
        autoApproveSelfInitiatedOutgoingTransfers: true,
        autoApproveSelfInitiatedIncomingTransfers: true,
        autoApproveAllIncomingTransfers: true,
        userPermissions: {
          canUpdateOutgoingApprovals: [],
          canUpdateIncomingApprovals: [],
          canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
          canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
          canUpdateAutoApproveAllIncomingTransfers: []
        }
      },
      updateHistory: [],
      cosmosCoinWrapperPaths: [],
      aliasPaths: [],
      invariants: {
        noCustomOwnershipTimes: true,
        maxSupplyPerId: '0',
        noForcefulPostMintTransfers: true,
        disablePoolCreation: true
      },
      activity: [],
      owners: [],
      challengeTrackers: [],
      approvalTrackers: [],
      claims: [],
      listings: [],
      views: {}
    },
    metadata: {
      fetchedAt: '1756500000000',
      fetchedAtBlock: '9007199254740995',
      name: 'Mock Collection 18',
      description: 'Mock collection metadata',
      image: 'ipfs://QmMockImage'
    }
  };

  it('defaults convertFunction to BigIntify when omitted so getCollection works out of the box', async () => {
    const api = new BitBadgesAPI({ apiUrl: 'https://api-testnet.bitbadges.io' });
    expect(api.ConvertFunction).toBe(BigIntify);

    api.axios.defaults.adapter = async (config) => ({
      data: MOCK_COLLECTION_RESPONSE,
      status: 200,
      statusText: 'OK',
      headers: {},
      config
    });

    const res = await api.getCollection('18');
    expect(res.collection.collectionId).toBe('18');
    expect(res.collection.createdBlock).toBe(9007199254740995n);
    expect(res.collection.validTokenIds[0].start).toBe(1n);
    expect(res.collection.validTokenIds[0].end).toBe(18446744073709551615n);
  });

  it('allows zero-arg construction on BaseBitBadgesApi, BitBadgesAPI, BitBadgesApi alias, and BitBadgesAdminAPI', () => {
    expect(BitBadgesApi).toBe(BitBadgesAPI);
    expect(new BaseBitBadgesApi().ConvertFunction).toBe(BigIntify);
    expect(new BitBadgesAPI().ConvertFunction).toBe(BigIntify);
    expect(new BitBadgesApi()).toBeInstanceOf(BitBadgesAPI);
    expect(new BitBadgesApi().ConvertFunction).toBe(BigIntify);
    expect(new BitBadgesAdminAPI().ConvertFunction).toBe(BigIntify);
  });

  it('preserves explicit convertFunction behavior for callers that pass one', async () => {
    const stringApi = new BitBadgesAPI({
      apiUrl: 'https://api-testnet.bitbadges.io',
      convertFunction: Stringify
    });
    expect(stringApi.ConvertFunction).toBe(Stringify);

    stringApi.axios.defaults.adapter = async (config) => ({
      data: MOCK_COLLECTION_RESPONSE,
      status: 200,
      statusText: 'OK',
      headers: {},
      config
    });

    const stringRes = await stringApi.getCollection('18');
    expect(stringRes.collection.createdBlock).toBe('9007199254740995');
    expect(stringRes.collection.validTokenIds[0].end).toBe('18446744073709551615');

    const numApi = new BitBadgesAPI({
      apiUrl: 'https://api-testnet.bitbadges.io',
      convertFunction: Numberify
    });
    expect(numApi.ConvertFunction).toBe(Numberify);
  });

  it('throws eagerly with a clear error naming convertFunction when given a non-function value', () => {
    for (const bad of [null, 'BigIntify', 123, {}]) {
      expect(() => new BitBadgesAPI({ apiUrl: 'https://api-testnet.bitbadges.io', convertFunction: bad as any })).toThrow(TypeError);
      expect(() => new BitBadgesAPI({ apiUrl: 'https://api-testnet.bitbadges.io', convertFunction: bad as any })).toThrow(/convertFunction/);
    }
  });

  it('hydrates getCollection when approvals omit recurringOwnershipTimes or resetTimeIntervals', async () => {
    const mockList = {
      listId: 'All',
      addresses: [],
      whitelist: false,
      uri: '',
      customData: ''
    };
    const collectionWithMissingRecurringTimes = {
      ...MOCK_COLLECTION_RESPONSE,
      collection: {
        ...MOCK_COLLECTION_RESPONSE.collection,
        collectionId: '1',
        collectionApprovals: [
          {
            toListId: 'All',
            fromListId: 'Mint',
            initiatedByListId: 'All',
            toList: mockList,
            fromList: { ...mockList, listId: 'Mint', addresses: ['Mint'], whitelist: true },
            initiatedByList: mockList,
            transferTimes: [{ start: '1', end: '18446744073709551615' }],
            tokenIds: [{ start: '1', end: '100' }],
            ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
            approvalId: 'legacy-mint-omitted',
            version: '0',
            approvalCriteria: {
              predeterminedBalances: {
                manualBalances: [],
                incrementedBalances: {
                  startBalances: [
                    {
                      amount: '1',
                      tokenIds: [{ start: '1', end: '1' }],
                      ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
                    }
                  ],
                  incrementTokenIdsBy: '1',
                  incrementOwnershipTimesBy: '0',
                  durationFromTimestamp: '0',
                  allowOverrideTimestamp: false,
                  allowOverrideWithAnyValidToken: false,
                  allowAmountScaling: false,
                  maxScalingMultiplier: '0'
                  // recurringOwnershipTimes intentionally omitted (as returned by live testnet collection "1")
                },
                orderCalculationMethod: {
                  useOverallNumTransfers: true,
                  usePerToAddressNumTransfers: false,
                  usePerFromAddressNumTransfers: false,
                  usePerInitiatedByAddressNumTransfers: false,
                  useMerkleChallengeLeafIndex: false,
                  challengeTrackerId: ''
                }
              },
              approvalAmounts: {
                overallApprovalAmount: '100',
                perToAddressApprovalAmount: '1',
                perFromAddressApprovalAmount: '0',
                perInitiatedByAddressApprovalAmount: '0',
                amountTrackerId: 'tracker-1'
                // resetTimeIntervals intentionally omitted
              }
            }
          },
          {
            toListId: 'All',
            fromListId: 'Mint',
            initiatedByListId: 'All',
            toList: mockList,
            fromList: { ...mockList, listId: 'Mint', addresses: ['Mint'], whitelist: true },
            initiatedByList: mockList,
            transferTimes: [{ start: '1', end: '18446744073709551615' }],
            tokenIds: [{ start: '1', end: '100' }],
            ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
            approvalId: 'legacy-mint-null',
            version: '0',
            approvalCriteria: {
              predeterminedBalances: {
                manualBalances: [],
                incrementedBalances: {
                  startBalances: [],
                  incrementTokenIdsBy: '0',
                  incrementOwnershipTimesBy: '0',
                  durationFromTimestamp: '0',
                  allowOverrideTimestamp: false,
                  recurringOwnershipTimes: null,
                  allowOverrideWithAnyValidToken: false,
                  allowAmountScaling: false,
                  maxScalingMultiplier: '0'
                },
                orderCalculationMethod: {
                  useOverallNumTransfers: true,
                  usePerToAddressNumTransfers: false,
                  usePerFromAddressNumTransfers: false,
                  usePerInitiatedByAddressNumTransfers: false,
                  useMerkleChallengeLeafIndex: false,
                  challengeTrackerId: ''
                }
              }
            }
          }
        ]
      }
    };

    const bigIntApi = new BitBadgesAPI({ apiUrl: 'https://api-testnet.bitbadges.io' });
    bigIntApi.axios.defaults.adapter = async (config) => ({
      data: collectionWithMissingRecurringTimes,
      status: 200,
      statusText: 'OK',
      headers: {},
      config
    });

    const res = await bigIntApi.getCollection('1');
    expect(res.collection.collectionId).toBe('1');
    expect(res.collection.collectionApprovals).toHaveLength(2);
    const firstRot = res.collection.collectionApprovals[0].approvalCriteria?.predeterminedBalances?.incrementedBalances.recurringOwnershipTimes;
    expect(firstRot?.startTime).toBe(0n);
    expect(firstRot?.intervalLength).toBe(0n);
    expect(firstRot?.chargePeriodLength).toBe(0n);
    const firstReset = res.collection.collectionApprovals[0].approvalCriteria?.approvalAmounts?.resetTimeIntervals;
    expect(firstReset?.startTime).toBe(0n);
    expect(firstReset?.intervalLength).toBe(0n);
    const secondRot = res.collection.collectionApprovals[1].approvalCriteria?.predeterminedBalances?.incrementedBalances.recurringOwnershipTimes;
    expect(secondRot?.startTime).toBe(0n);

    const stringApi = new BitBadgesAPI({ apiUrl: 'https://api-testnet.bitbadges.io', convertFunction: Stringify });
    stringApi.axios.defaults.adapter = async (config) => ({
      data: collectionWithMissingRecurringTimes,
      status: 200,
      statusText: 'OK',
      headers: {},
      config
    });

    const stringRes = await stringApi.getCollection('1');
    const strRot = stringRes.collection.collectionApprovals[0].approvalCriteria?.predeterminedBalances?.incrementedBalances.recurringOwnershipTimes;
    expect(strRot?.startTime).toBe('0');
    expect(strRot?.intervalLength).toBe('0');
    expect(strRot?.chargePeriodLength).toBe('0');
  });
});

describe('BaseBitBadgesApi default axios timeout (SDK-6)', () => {
  it('sets a sensible default timeout so stalled requests cannot hang indefinitely', () => {
    expect(DEFAULT_API_TIMEOUT_MS).toBe(30_000);
    expect(new BaseBitBadgesApi().axios.defaults.timeout).toBe(DEFAULT_API_TIMEOUT_MS);
    expect(new BitBadgesAPI().axios.defaults.timeout).toBe(DEFAULT_API_TIMEOUT_MS);
  });

  it('allows callers to override timeout including 0 to disable', () => {
    expect(new BaseBitBadgesApi({ timeout: 5_000 }).axios.defaults.timeout).toBe(5_000);
    expect(new BitBadgesAPI({ timeout: 0 }).axios.defaults.timeout).toBe(0);
  });
});

describe('BitBadgesCollection & BitBadgesUserInfo O(N) response merges (SDK-6)', () => {
  it('merges collection views and _docId arrays in place while preserving insertion order and replacing duplicates with newer entries', () => {
    const baseCollectionData: any = {
      _docId: '42',
      collectionId: '42',
      createdBy: 'bb1creator',
      manager: 'bb1creator',
      createdBlock: 1n,
      createdTimestamp: 1n,
      validTokenIds: [{ start: 1n, end: 10n }],
      standards: [],
      customData: '',
      isArchived: false,
      mintEscrowAddress: 'bb1creator',
      collectionMetadata: { uri: 'ipfs://col', customData: '' },
      tokenMetadata: [],
      collectionApprovals: [],
      collectionPermissions: {
        canDeleteCollection: [],
        canArchiveCollection: [],
        canUpdateStandards: [],
        canUpdateCustomData: [],
        canUpdateManager: [],
        canUpdateCollectionMetadata: [],
        canUpdateValidTokenIds: [],
        canUpdateTokenMetadata: [],
        canUpdateCollectionApprovals: [],
        canAddMoreAliasPaths: [],
        canAddMoreCosmosCoinWrapperPaths: []
      },
      defaultBalances: {
        balances: [],
        outgoingApprovals: [],
        incomingApprovals: [],
        autoApproveSelfInitiatedOutgoingTransfers: true,
        autoApproveSelfInitiatedIncomingTransfers: true,
        autoApproveAllIncomingTransfers: true,
        userPermissions: {
          canUpdateOutgoingApprovals: [],
          canUpdateIncomingApprovals: [],
          canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
          canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
          canUpdateAutoApproveAllIncomingTransfers: []
        }
      },
      updateHistory: [],
      cosmosCoinWrapperPaths: [],
      aliasPaths: [],
      invariants: {
        noCustomOwnershipTimes: true,
        maxSupplyPerId: 0n,
        noForcefulPostMintTransfers: true,
        disablePoolCreation: true
      },
      activity: [
        {
          _docId: 'act-1',
          collectionId: '42',
          from: 'Mint',
          to: ['bb1a'],
          initiatedBy: 'bb1a',
          balances: [],
          timestamp: 10n,
          block: 1n,
          txHash: 'old'
        },
        {
          _docId: 'act-2',
          collectionId: '42',
          from: 'Mint',
          to: ['bb1b'],
          initiatedBy: 'bb1b',
          balances: [],
          timestamp: 20n,
          block: 2n,
          txHash: 'keep'
        }
      ],
      owners: [],
      challengeTrackers: [],
      approvalTrackers: [],
      claims: [],
      listings: [],
      tokenFloorPrices: [],
      views: {
        v1: { ids: ['id-1', 'id-2'], pagination: { bookmark: 'b1', hasMore: true }, type: 'transferActivity' }
      }
    };

    const col = new BitBadgesCollection<bigint>(baseCollectionData);
    const update = new BitBadgesCollection<bigint>({
      ...baseCollectionData,
      activity: [
        {
          _docId: 'act-1',
          collectionId: '42',
          from: 'Mint',
          to: ['bb1a'],
          initiatedBy: 'bb1a',
          balances: [],
          timestamp: 10n,
          block: 1n,
          txHash: 'updated'
        },
        {
          _docId: 'act-3',
          collectionId: '42',
          from: 'Mint',
          to: ['bb1c'],
          initiatedBy: 'bb1c',
          balances: [],
          timestamp: 30n,
          block: 3n,
          txHash: 'new'
        }
      ],
      views: {
        v1: { ids: ['id-2', 'id-3', 'id-1', 'id-4'], pagination: { bookmark: 'b2', hasMore: false }, type: 'transferActivity' }
      }
    });

    col.updateWithNewResponse(update);

    expect(col.views.v1?.ids).toEqual(['id-1', 'id-2', 'id-3', 'id-4']);
    expect(col.views.v1?.pagination).toEqual({ bookmark: 'b2', hasMore: false });
    expect(col.activity.map((a) => [a._docId, (a as any).txHash])).toEqual([
      ['act-1', 'updated'],
      ['act-2', 'keep'],
      ['act-3', 'new']
    ]);
  });

  it('merges user views and deduplicates account arrays by _docId while preserving existing ordering semantics', () => {
    const baseUserData: any = {
      _docId: 'bb1user',
      address: 'bb1user',
      bitbadgesAddress: 'bb1user',
      ethAddress: '0x1111111111111111111111111111111111111111',
      publicKey: '',
      pubKeyType: 'secp256k1',
      accountNumber: 1n,
      sequence: 1n,
      balances: [],
      collected: [],
      activity: [
        {
          _docId: 'a1',
          collectionId: '1',
          from: 'Mint',
          to: ['bb1user'],
          initiatedBy: 'bb1user',
          balances: [],
          timestamp: 100n,
          block: 1n,
          txHash: 'first'
        },
        {
          _docId: 'a2',
          collectionId: '1',
          from: 'Mint',
          to: ['bb1user'],
          initiatedBy: 'bb1user',
          balances: [],
          timestamp: 200n,
          block: 2n,
          txHash: 'second'
        }
      ],
      challengeTrackers: [],
      approvalTrackers: [],
      siwbbRequests: [],
      claimActivity: [],
      pointsActivity: [],
      views: {
        transferActivity: { ids: ['a1', 'a2'], pagination: { bookmark: 'p1', hasMore: true }, type: 'transferActivity' }
      }
    };

    const user = new BitBadgesUserInfo<bigint>(baseUserData);
    const update = new BitBadgesUserInfo<bigint>({
      ...baseUserData,
      activity: [
        {
          _docId: 'a1',
          collectionId: '1',
          from: 'Mint',
          to: ['bb1user'],
          initiatedBy: 'bb1user',
          balances: [],
          timestamp: 100n,
          block: 1n,
          txHash: 'duplicate'
        },
        {
          _docId: 'a3',
          collectionId: '1',
          from: 'Mint',
          to: ['bb1user'],
          initiatedBy: 'bb1user',
          balances: [],
          timestamp: 300n,
          block: 3n,
          txHash: 'third'
        }
      ],
      views: {
        transferActivity: { ids: ['a2', 'a3', 'a1'], pagination: { bookmark: 'p2', hasMore: false }, type: 'transferActivity' }
      }
    });

    user.updateWithNewResponse(update);

    expect(user.views.transferActivity?.ids).toEqual(['a1', 'a2', 'a3']);
    expect(user.activity).toHaveLength(3);
    const byId = Object.fromEntries(user.activity.map((a) => [a._docId, (a as any).txHash]));
    expect(byId).toEqual({ a1: 'first', a2: 'second', a3: 'third' });
  });

  it('resolves large collection/user views via O(N+V) Map lookup preserving first-match and undefined for missing docs', () => {
    const activity = Array.from({ length: 25 }, (_, i) => ({
      _docId: `act-${i}`,
      collectionId: '42',
      from: 'Mint',
      to: ['bb1user'],
      initiatedBy: 'bb1user',
      balances: [],
      timestamp: BigInt(100 + i),
      block: BigInt(i),
      txHash: `tx-${i}`
    }));
    // Add duplicate _docId to assert first-match parity with Array.prototype.find
    activity.push({ ...activity[3], txHash: 'tx-3-dup' });

    const col = new BitBadgesCollection<bigint>({
      _docId: '42',
      collectionId: '42',
      createdBy: 'bb1creator',
      manager: 'bb1creator',
      createdBlock: 1n,
      createdTimestamp: 1n,
      validTokenIds: [
        { start: 1n, end: 10n },
        { start: 50n, end: 99n }
      ],
      standards: [],
      customData: '',
      isArchived: false,
      mintEscrowAddress: 'bb1creator',
      collectionMetadata: { uri: 'ipfs://col', customData: '', metadata: { name: 'Col', description: '', image: '' } },
      tokenMetadata: [
        {
          uri: 'ipfs://tok/{id}',
          fetchedUri: 'ipfs://tok/1',
          customData: '',
          tokenIds: [{ start: 1n, end: 1n }],
          metadata: { name: 'One', description: '', image: '' }
        },
        {
          uri: 'ipfs://tok/{id}',
          customData: '',
          tokenIds: [{ start: 2n, end: 3n }]
        }
      ],
      collectionApprovals: [],
      collectionPermissions: {
        canDeleteCollection: [{ permanentlyPermittedTimes: [{ start: 1n, end: 1000n }], permanentlyForbiddenTimes: [] }],
        canArchiveCollection: [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: [{ start: 1n, end: 1000n }] }],
        canUpdateStandards: [],
        canUpdateCustomData: [],
        canUpdateManager: [],
        canUpdateCollectionMetadata: [],
        canUpdateValidTokenIds: [],
        canUpdateTokenMetadata: [],
        canUpdateCollectionApprovals: [],
        canAddMoreAliasPaths: [],
        canAddMoreCosmosCoinWrapperPaths: []
      },
      defaultBalances: {
        balances: [],
        outgoingApprovals: [],
        incomingApprovals: [],
        autoApproveSelfInitiatedOutgoingTransfers: true,
        autoApproveSelfInitiatedIncomingTransfers: true,
        autoApproveAllIncomingTransfers: true,
        userPermissions: {
          canUpdateOutgoingApprovals: [],
          canUpdateIncomingApprovals: [],
          canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
          canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
          canUpdateAutoApproveAllIncomingTransfers: []
        }
      },
      updateHistory: [],
      cosmosCoinWrapperPaths: [],
      aliasPaths: [],
      invariants: {
        noCustomOwnershipTimes: false,
        maxSupplyPerId: 0n,
        noForcefulPostMintTransfers: false,
        disablePoolCreation: false,
        evmQueryChallenges: []
      },
      activity,
      owners: [],
      challengeTrackers: [],
      approvalTrackers: [],
      listings: [],
      claims: [],
      views: {
        all: {
          ids: ['act-24', 'act-3', 'missing-id', 'act-0'],
          pagination: { bookmark: '', hasMore: false },
          type: 'transferActivity'
        }
      }
    } as any);

    const view = col.getActivityView('all');
    expect(view.map((d) => d?._docId)).toEqual(['act-24', 'act-3', undefined, 'act-0']);
    expect((view[1] as any).txHash).toBe('tx-3');

    expect(col.getMaxTokenId()).toBe(99n);
    expect(col.checkCanDeleteCollection(500n)).toBeNull();
    expect(col.checkCanArchiveCollection(500n)).toBeInstanceOf(Error);

    const prunedMeta = col.pruneMetadataToFetch({ uris: ['ipfs://tok/1', 'ipfs://tok/2'], tokenIds: [1n, 2n] });
    expect(prunedMeta.doNotFetchCollectionMetadata).toBe(true);
    expect(prunedMeta.uris).toEqual(['ipfs://tok/2', 'ipfs://tok/2']);
    expect(col.isRedundantRequest({ metadataToFetch: { uris: ['ipfs://tok/1'] } })).toBe(true);
    expect(col.isRedundantRequest({ metadataToFetch: { uris: ['ipfs://tok/2'] } })).toBe(false);

    const resp = new GetCollectionsSuccessResponse<bigint>({ collections: [col] });
    const converted = resp.convert(Stringify);
    expect(converted.collections[0]).toBeInstanceOf(BitBadgesCollection);
    expect(converted.collections[0]?.createdBlock).toBe('1');
    expect(converted.collections[0]?.getMaxTokenId()).toBe(99n);

    const user = new BitBadgesUserInfo<bigint>({
      _docId: 'bb1user',
      address: 'bb1user',
      bitbadgesAddress: 'bb1user',
      ethAddress: '0x0',
      chain: 'Cosmos',
      pubKeyType: 'secp256k1',
      publicKey: '',
      accountNumber: 1n,
      sequence: 1n,
      seenActivity: 0n,
      createdAt: 0n,
      collected: [],
      activity,
      challengeTrackers: [],
      approvalTrackers: [],
      siwbbRequests: [],
      claimActivity: [],
      pointsActivity: [],
      views: {
        v: { ids: ['act-10', 'act-3', 'nope'], pagination: { bookmark: '', hasMore: false }, type: 'transferActivity' }
      }
    } as any);

    const userView = user.getAccountActivityView('v');
    expect(userView.map((d) => d?._docId)).toEqual(['act-10', 'act-3', undefined]);
    expect((userView[1] as any).txHash).toBe('tx-3');
  });
});
