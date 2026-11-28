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
