import { Interface } from 'ethers';
import { TokenCollection } from '../../proto/tokenization/collections_pb.js';
import { QueryResolveDenomRequest, QueryResolveDenomResponse } from '../../proto/tokenization/query_pb.js';
import { GAMM_PRECOMPILE_ABI, PRECOMPILE_ABI } from './abi.js';

describe('On-chain creation metadata & precompile query parity', () => {
  it('round-trips TokenCollection createdBlock and createdTimestamp in binary and JSON', () => {
    const col = new TokenCollection({
      collectionId: '42',
      createdBlock: 123456n,
      createdTimestamp: 1735689600123n
    });

    const decoded = TokenCollection.fromBinary(col.toBinary());
    expect(decoded.collectionId).toBe('42');
    expect(decoded.createdBlock).toBe(123456n);
    expect(decoded.createdTimestamp).toBe(1735689600123n);

    const json = col.toJson();
    expect((json as Record<string, unknown>).createdBlock).toBe('123456');
    expect((json as Record<string, unknown>).createdTimestamp).toBe('1735689600123');
    const fromJson = TokenCollection.fromJson(json);
    expect(fromJson.createdBlock).toBe(123456n);
    expect(fromJson.createdTimestamp).toBe(1735689600123n);
  });

  it('round-trips TokenCollection verifiedStandards (tag 19) in binary and JSON with pre-v37 backwards compat', () => {
    const col = new TokenCollection({
      collectionId: '42',
      standards: ['UntrustedSpoof'],
      verifiedStandards: ['NFTs', 'Smart Token']
    });

    const decoded = TokenCollection.fromBinary(col.toBinary());
    expect(decoded.collectionId).toBe('42');
    expect(decoded.standards).toEqual(['UntrustedSpoof']);
    expect(decoded.verifiedStandards).toEqual(['NFTs', 'Smart Token']);

    const json = col.toJson();
    expect((json as Record<string, unknown>).standards).toEqual(['UntrustedSpoof']);
    expect((json as Record<string, unknown>).verifiedStandards).toEqual(['NFTs', 'Smart Token']);

    const fromJson = TokenCollection.fromJson(json);
    expect(fromJson.standards).toEqual(['UntrustedSpoof']);
    expect(fromJson.verifiedStandards).toEqual(['NFTs', 'Smart Token']);

    // Pre-v37 JSON (omitted or null verifiedStandards) must default to []
    const preV37Omitted = TokenCollection.fromJson({ collectionId: '42', standards: ['NFTs'] });
    expect(preV37Omitted.standards).toEqual(['NFTs']);
    expect(preV37Omitted.verifiedStandards).toEqual([]);

    const preV37Null = TokenCollection.fromJson({ collectionId: '42', verifiedStandards: null });
    expect(preV37Null.verifiedStandards).toEqual([]);

    const empty = TokenCollection.fromJson({ collectionId: '42', verifiedStandards: [] });
    expect(empty.verifiedStandards).toEqual([]);

    // Pre-v37 binary without tag 19 must default verifiedStandards to []
    const preV37Binary = new TokenCollection({ collectionId: '42', standards: ['NFTs'] }).toBinary();
    const decodedPreV37 = TokenCollection.fromBinary(preV37Binary);
    expect(decodedPreV37.standards).toEqual(['NFTs']);
    expect(decodedPreV37.verifiedStandards).toEqual([]);
  });

  it('round-trips QueryResolveDenomRequest and QueryResolveDenomResponse', () => {
    const req = new QueryResolveDenomRequest({ denom: 'badges:1:nft-42' });
    expect(QueryResolveDenomRequest.fromBinary(req.toBinary()).denom).toBe('badges:1:nft-42');

    const resp = new QueryResolveDenomResponse({
      pathType: 'wrapper',
      collectionId: '1',
      baseDenom: 'nft-42',
      matchedTokenId: '42'
    });
    const decoded = QueryResolveDenomResponse.fromBinary(resp.toBinary());
    expect(decoded.pathType).toBe('wrapper');
    expect(decoded.collectionId).toBe('1');
    expect(decoded.baseDenom).toBe('nft-42');
    expect(decoded.matchedTokenId).toBe('42');
  });

  it('exposes resolveDenom, getBalanceForToken, and getCollectionStats on Tokenization PRECOMPILE_ABI', () => {
    const iface = new Interface(PRECOMPILE_ABI);
    for (const fn of ['resolveDenom', 'getBalanceForToken', 'getCollectionStats']) {
      const fragment = iface.getFunction(fn);
      expect(fragment).not.toBeNull();
      expect(fragment!.stateMutability).toBe('view');
      expect(iface.encodeFunctionData(fn, ['{}'])).toMatch(/^0x[0-9a-f]+$/i);
    }
  });

  it('exposes all 8 GAMM/PoolManager read queries on GAMM_PRECOMPILE_ABI', () => {
    const iface = new Interface(GAMM_PRECOMPILE_ABI);
    const readMethods = [
      'spotPrice',
      'getTotalVolumeForPool',
      'getTakerFeesTracker',
      'estimateSwapExactAmountIn',
      'estimateSwapExactAmountOut',
      'getTotalPoolLiquidity',
      'getTradingPairTakerFee',
      'getNumPools'
    ];
    for (const fn of readMethods) {
      const fragment = iface.getFunction(fn);
      expect(fragment).not.toBeNull();
      expect(fragment!.stateMutability).toBe('view');
      expect(iface.encodeFunctionData(fn, ['{}'])).toMatch(/^0x[0-9a-f]+$/i);
    }
  });
});
