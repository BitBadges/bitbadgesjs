import {
  cosmosDecToDecimalString,
  convertMsgCreateBalancerPool,
  convertMsgJoinPool,
  convertMsgExitPool,
  convertMsgSwapExactAmountIn,
  convertMsgSwapExactAmountInWithIBCTransfer
} from './data-converter.js';

describe('SDK-M1 — precompile data-converter decimal & uint64 precision', () => {
  describe('cosmosDecToDecimalString', () => {
    it('preserves 1e-7 and full 18-decimal precision without scientific notation', () => {
      expect(cosmosDecToDecimalString('0.0000001')).toBe('0.0000001');
      expect(cosmosDecToDecimalString(0.0000001)).toBe('0.0000001');
      expect(cosmosDecToDecimalString('1e-7')).toBe('0.0000001');
      expect(cosmosDecToDecimalString('1.25e-10')).toBe('0.000000000125');
      expect(cosmosDecToDecimalString('0.000000000000000001')).toBe('0.000000000000000001');
      expect(cosmosDecToDecimalString('0.123456789012345678')).toBe('0.123456789012345678');
      expect(cosmosDecToDecimalString('0.003000000000000000')).toBe('0.003');
      expect(cosmosDecToDecimalString('3000000000000000')).toBe('0.003');
      expect(cosmosDecToDecimalString('100000000000')).toBe('0.0000001');
      expect(cosmosDecToDecimalString('1')).toBe('0.000000000000000001');
      expect(cosmosDecToDecimalString(1n)).toBe('0.000000000000000001');
      expect(cosmosDecToDecimalString('999999999999999999')).toBe('0.999999999999999999');
    });

    it('returns "0" for zero, negative, >= 1, and invalid values', () => {
      for (const zeroLike of [
        '0',
        0,
        0n,
        '0.0',
        '0.000000000000000000',
        '1.0',
        '2.5',
        '1000000000000000000',
        '1e0',
        '-0.003',
        '-100',
        'abc'
      ]) {
        expect(cosmosDecToDecimalString(zeroLike as any)).toBe('0');
      }
    });

    it('preserves 1e-7 and 18-decimal swap_fee / exit_fee inside convertMsgCreateBalancerPool', () => {
      const converted = convertMsgCreateBalancerPool({
        poolParams: {
          swapFee: '0.0000001',
          exitFee: '0.123456789012345678'
        },
        poolAssets: [{ token: { denom: 'abadge', amount: '1000000000000000000' }, weight: '100' }]
      } as any);

      expect(converted.pool_params).toEqual({
        swap_fee: '0.0000001',
        exit_fee: '0.123456789012345678'
      });
      expect(JSON.stringify(converted)).not.toContain('1e-7');
    });
  });

  describe('uint64 poolId precision above Number.MAX_SAFE_INTEGER', () => {
    const OVER_SAFE = '9007199254740993';
    const U64_MAX = '18446744073709551615';

    it('keeps safe poolIds numeric and preserves oversized uint64 poolIds as exact strings without truncation', () => {
      // Safe uint64 stays numeric
      expect(convertMsgJoinPool({ poolId: '42', shareOutAmount: '100', tokenInMaxs: [] } as any).pool_id).toBe(42);
      expect(convertMsgExitPool({ poolId: 7, shareInAmount: '50', tokenOutMins: [] } as any).pool_id).toBe(7);

      // Oversized uint64 string & bigint preserve exact digits (no truncation to 9007199254740992)
      const join = convertMsgJoinPool({ poolId: OVER_SAFE, shareOutAmount: '100', tokenInMaxs: [] } as any);
      expect(join.pool_id).toBe(OVER_SAFE);
      expect(() => JSON.stringify(join)).not.toThrow();

      const exit = convertMsgExitPool({ poolId: BigInt(U64_MAX), shareInAmount: '50', tokenOutMins: [] } as any);
      expect(exit.pool_id).toBe(U64_MAX);
      expect(() => JSON.stringify(exit)).not.toThrow();

      const swap = convertMsgSwapExactAmountIn({
        routes: [
          { poolId: '1', tokenOutDenom: 'abadge' },
          { poolId: OVER_SAFE, tokenOutDenom: 'ibc/abc' }
        ],
        tokenIn: { denom: 'uatom', amount: '1000' },
        tokenOutMinAmount: '1'
      } as any);
      expect(swap.routes).toEqual([
        { pool_id: 1, token_out_denom: 'abadge' },
        { pool_id: OVER_SAFE, token_out_denom: 'ibc/abc' }
      ]);

      const swapIbc = convertMsgSwapExactAmountInWithIBCTransfer({
        routes: [{ poolId: U64_MAX, tokenOutDenom: 'abadge' }],
        tokenIn: { denom: 'uatom', amount: '1000' },
        tokenOutMinAmount: '1'
      } as any);
      expect(swapIbc.routes[0].pool_id).toBe(U64_MAX);
    });

    it('rejects already-corrupted unsafe JS numbers and malformed poolId strings', () => {
      expect(() =>
        convertMsgJoinPool({ poolId: Number(OVER_SAFE), shareOutAmount: '100', tokenInMaxs: [] } as any)
      ).toThrow(/safe integer/i);
      expect(() =>
        convertMsgExitPool({ poolId: '12abc', shareInAmount: '100', tokenOutMins: [] } as any)
      ).toThrow(/unsigned integer/i);
      expect(() =>
        convertMsgSwapExactAmountIn({
          routes: [{ poolId: '-1', tokenOutDenom: 'abadge' }],
          tokenIn: { denom: 'abadge', amount: '1' },
          tokenOutMinAmount: '1'
        } as any)
      ).toThrow(/unsigned integer/i);
    });
  });
});
