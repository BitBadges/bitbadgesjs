import { Any } from '@bufbuild/protobuf';
import { Coin, DecCoin } from '@/proto/cosmos/base/v1beta1/coin_pb.js';
import { Params as FeemarketParams } from '@/proto/cosmos/evm/feemarket/v1/feemarket_pb.js';
import { WeightedVoteOption as GovV1Beta1WeightedVoteOption } from '@/proto/cosmos/gov/v1beta1/gov_pb.js';
import { MsgCreateGroupPolicy } from '@/proto/cosmos/group/v1/tx_pb.js';
import { PercentageDecisionPolicy } from '@/proto/cosmos/group/v1/types_pb.js';
import { MsgCreateContinuousFund } from '@/proto/cosmos/protocolpool/v1/tx_pb.js';
import { PoolAsset, PoolParams } from '@/proto/gamm/poolmodels/balancer/balancerPool_pb.js';
import { MsgSetValue } from '@/proto/maps/tx_pb.js';
import { UserRoyalties } from '@/proto/tokenization/approval_conditions_pb.js';
import { convertSnakeKeysToCamel } from '@/transactions/amino/objectConverter.js';
import { AminoTypesClass } from '@/transactions/amino/registry.js';
import { makeSignDoc, serializeSignDoc, sortedJsonStringify } from './signDoc.js';
import { convertProtoMessagesToAmino, pruneAminoEmpties } from './transaction.js';
import { createProtoMsg } from './utils.js';

describe('signDoc canonical key sorting', () => {
  it('sorts object keys by UTF-16 / ASCII codepoint order rather than locale collation', () => {
    // In ASCII / UTF-8 byte order: 'A' (65) < 'Z' (90) < '_' (95) < 'a' (97) < 'z' (122).
    // localeCompare orders '_' before 'a' and interleaves uppercase/lowercase ('a' < 'A' or 'A' < 'a' depending on locale).
    const input = {
      b: 1,
      A: 2,
      _x: 3,
      a: 4,
      Z: 5,
      a_b: 6,
      aB: 7
    };
    expect(sortedJsonStringify(input)).toBe('{"A":2,"Z":5,"_x":3,"a":4,"aB":7,"a_b":6,"b":1}');
  });

  it('produces deterministic UTF-8 SignDoc bytes with codepoint-sorted nested keys', () => {
    const doc = makeSignDoc(
      [{ type: 'example/Msg', value: { zField: '1', _field: '2', AField: '3', aField: '4' } }],
      { amount: [{ denom: 'ubadge', amount: '100' }], gas: '200000' },
      'bitbadges-1',
      '',
      '1',
      '0'
    );
    const serialized = new TextDecoder().decode(serializeSignDoc(doc));
    expect(serialized).toContain('"value":{"AField":"3","_field":"2","aField":"4","zField":"1"}');
  });
});

describe('message-scoped Amino customtype zero restoration and null guards', () => {
  it('omits empty plain string fields such as maps.MsgSetValue.value instead of coercing to "0"', () => {
    const msg = new MsgSetValue({
      creator: 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs0y526',
      mapId: 'my-map',
      key: 'k',
      value: ''
    });
    const [amino] = convertProtoMessagesToAmino([createProtoMsg(msg)]);
    expect(amino.type).toBe('maps/SetValue');
    expect((amino.value as Record<string, unknown>).value).toBeUndefined();
  });

  it('omits empty plain string PercentageDecisionPolicy.percentage (direct and inside Any) instead of coercing to "0"', () => {
    const policy = new PercentageDecisionPolicy({ percentage: '' });
    const [directAmino] = convertProtoMessagesToAmino([createProtoMsg(policy)]);
    expect(directAmino.type).toBe('cosmos-sdk/PercentageDecisionPolicy');
    expect((directAmino.value as Record<string, unknown>).percentage).toBeUndefined();

    const wrapped = new MsgCreateGroupPolicy({
      admin: 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs0y526',
      groupId: 1n,
      decisionPolicy: Any.pack(policy)
    });
    const [wrappedAmino] = convertProtoMessagesToAmino([createProtoMsg(wrapped)]);
    const innerPolicy = (wrappedAmino.value as Record<string, any>).decision_policy;
    expect(innerPolicy.type).toBe('cosmos-sdk/PercentageDecisionPolicy');
    expect(innerPolicy.value.percentage).toBeUndefined();
  });

  it('distinguishes colliding LegacyDec vs Uint/Int fields per protobuf message type', () => {
    // percentage: LegacyDec in protocolpool vs Uint in tokenization.UserRoyalties
    expect(pruneAminoEmpties({ percentage: '' }, MsgCreateContinuousFund)).toEqual({
      percentage: '0.000000000000000000'
    });
    expect(pruneAminoEmpties({ percentage: '' }, UserRoyalties)).toEqual({
      percentage: '0'
    });

    // amount: LegacyDec in DecCoin vs Int in Coin
    expect(pruneAminoEmpties({ denom: 'ubadge', amount: '' }, DecCoin)).toEqual({
      denom: 'ubadge',
      amount: '0.000000000000000000'
    });
    expect(pruneAminoEmpties({ denom: 'ubadge', amount: '' }, Coin)).toEqual({
      denom: 'ubadge',
      amount: '0'
    });

    // weight: LegacyDec in gov v1beta1 WeightedVoteOption vs Int in balancer PoolAsset
    expect(pruneAminoEmpties({ option: 1, weight: '' }, GovV1Beta1WeightedVoteOption)).toEqual({
      option: 1,
      weight: '0.000000000000000000'
    });
    expect(pruneAminoEmpties({ weight: '' }, PoolAsset)).toEqual({
      weight: '0'
    });

    // base_fee & min_gas_price: LegacyDec in feemarket.Params
    expect(pruneAminoEmpties({ base_fee: '', min_gas_price: '' }, FeemarketParams)).toEqual({
      base_fee: '0.000000000000000000',
      min_gas_price: '0.000000000000000000'
    });

    // swap_fee & exit_fee: LegacyDec in balancer PoolParams
    expect(pruneAminoEmpties({ swap_fee: '', exit_fee: '' }, PoolParams)).toEqual({
      swap_fee: '0.000000000000000000',
      exit_fee: '0.000000000000000000'
    });
  });

  it('handles null values safely in convertSnakeKeysToCamel and AminoTypesClass.toAmino', () => {
    expect(convertSnakeKeysToCamel(null)).toBeNull();
    expect(convertSnakeKeysToCamel({ a_b: null, nested_obj: { c_d: null }, items: [null, { e_f: 1 }] })).toEqual({
      aB: null,
      nestedObj: { cD: null },
      items: [null, { eF: 1 }]
    });

    const customAmino = new AminoTypesClass({
      '/test.NullMsg': {
        aminoType: 'test/NullMsg',
        toAmino: (val) => val,
        fromAmino: (val) => val
      }
    });
    expect(customAmino.toAmino({ typeUrl: '/test.NullMsg', value: { a: null, b: [null, { c: 'ok' }] } })).toEqual({
      type: 'test/NullMsg',
      value: { a: null, b: [null, { c: 'ok' }] }
    });
  });
});
