import { Wallet } from 'ethers';
import { convertToCosmosAddress } from '@/address-converter/converter.js';
import {
  computeTransferDigest,
  transferDigestPreimage,
  isValidTransferDigest,
  assertValidTransferDigest,
  TRANSFER_DIGEST_DOMAIN_V1
} from './transfer-digest.js';
import { ETHSignatureChallenge, VoteProof, VotingChallenge } from './misc.js';
import { ApprovalCriteria, IncomingApprovalCriteria, OutgoingApprovalCriteria } from './approvals.js';
import { auditCollection } from './audit.js';
import { validateTransaction } from './validate.js';
import { MsgCastVote } from '@/transactions/messages/bitbadges/tokenization/msgCastVote.js';
import { encodeTokenizationMsgFromJson } from '@/transactions/messages/bitbadges/tokenization/fromJson.js';
import {
  buildQueryGetVoteRequest,
  buildQueryGetVotesRequest,
  generateEndpointGetVote,
  generateEndpointGetVotes
} from '@/node-rest-api/votes.js';
import * as protoChallenges from '@/proto/tokenization/challenges_pb.js';
import * as protoQuery from '@/proto/tokenization/query_pb.js';
import * as protoTx from '@/proto/tokenization/tx_pb.js';
import { BigIntify, Stringify } from '@/common/string-numbers.js';

const MAX_U64 = '18446744073709551615';
const MAX_U64_MINUS_1 = '18446744073709551614';

describe('Canonical Transfer Digest (BB-483 — byte-for-byte Go parity)', () => {
  describe('4 Mandatory Golden SHA-256 Vectors', () => {
    it('V1: Mint single balance with uint64 max ownershipTimes', () => {
      const from = 'Mint';
      const to = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
      const balances = [
        {
          amount: '10',
          tokenIds: [{ start: '1', end: '1' }],
          ownershipTimes: [{ start: '1', end: MAX_U64 }]
        }
      ];

      const expectedPreimage =
        TRANSFER_DIGEST_DOMAIN_V1 +
        '4:Mint' +
        '41:bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu' +
        '1:1' +
        '2:10' +
        '1:1' +
        '1:1' +
        '1:1' +
        '1:1' +
        '1:1' +
        '20:18446744073709551615';

      expect(transferDigestPreimage(from, to, balances)).toBe(expectedPreimage);
      const digest = computeTransferDigest(from, to, balances);
      expect(isValidTransferDigest(digest)).toBe(true);
      expect(digest).toBe('7229a6b9878e453551748225a8aa57394d5eaf28e7604d2aab64821e3acb8c22');
    });

    it('V2: Unsorted multi-balance tie-breaking canonical order', () => {
      const from = 'bb1sender000000000000000000000000000000000';
      const to = 'bb1recip0000000000000000000000000000000000';
      const balances = [
        {
          amount: '10',
          tokenIds: [{ start: '2', end: '2' }],
          ownershipTimes: [{ start: '1', end: '100' }]
        },
        {
          amount: '5',
          tokenIds: [
            { start: '1', end: '1' },
            { start: '3', end: '3' }
          ],
          ownershipTimes: [{ start: '10', end: '20' }]
        },
        {
          amount: '5',
          tokenIds: [{ start: '10', end: '10' }],
          ownershipTimes: [{ start: '1', end: '5' }]
        },
        {
          amount: '2',
          tokenIds: [{ start: '20', end: '20' }],
          ownershipTimes: [{ start: '1', end: '50' }]
        }
      ];

      const expectedPreimage =
        TRANSFER_DIGEST_DOMAIN_V1 +
        '42:bb1sender000000000000000000000000000000000' +
        '42:bb1recip0000000000000000000000000000000000' +
        '1:4' +
        // 1) Amount=2
        '1:2' + '1:1' + '2:20' + '2:20' + '1:1' + '1:1' + '2:50' +
        // 2) Amount=5, len(TokenIds)=1 ([10-10])
        '1:5' + '1:1' + '2:10' + '2:10' + '1:1' + '1:1' + '1:5' +
        // 3) Amount=5, len(TokenIds)=2 ([1-1],[3-3])
        '1:5' + '1:2' + '1:1' + '1:1' + '1:3' + '1:3' + '1:1' + '2:10' + '2:20' +
        // 4) Amount=10
        '2:10' + '1:1' + '1:2' + '1:2' + '1:1' + '1:1' + '3:100';

      expect(transferDigestPreimage(from, to, balances)).toBe(expectedPreimage);
      const digest = computeTransferDigest(from, to, balances);
      expect(isValidTransferDigest(digest)).toBe(true);
      expect(digest).toBe('9c26dd623c79995382fff1277c7869e8de8aabc471648fd530723223fad64d60');
    });

    it('V3: Split adjacent range merging ([1-1] + [2-2] == [1-2]) and zero-balance dropping', () => {
      const from = 'bb1alice0000000000000000000000000000000000';
      const to = 'bb1bob000000000000000000000000000000000000';
      const balances = [
        {
          amount: '7',
          tokenIds: [{ start: '2', end: '2' }],
          ownershipTimes: [{ start: '100', end: '200' }]
        },
        {
          amount: '7',
          tokenIds: [{ start: '1', end: '1' }],
          ownershipTimes: [{ start: '100', end: '200' }]
        },
        {
          amount: '0',
          tokenIds: [{ start: '50', end: '60' }],
          ownershipTimes: [{ start: '1', end: '10' }]
        }
      ];

      const expectedPreimage =
        TRANSFER_DIGEST_DOMAIN_V1 +
        '42:bb1alice0000000000000000000000000000000000' +
        '42:bb1bob000000000000000000000000000000000000' +
        '1:1' +
        '1:7' +
        '1:1' + '1:1' + '1:2' +
        '1:1' + '3:100' + '3:200';

      expect(transferDigestPreimage(from, to, balances)).toBe(expectedPreimage);
      const digest = computeTransferDigest(from, to, balances);
      expect(isValidTransferDigest(digest)).toBe(true);
      expect(digest).toBe('82a2fe9d447bb677e6c3897c8d6c88ef5deeb549d0c9865592acbc82b62b1e2f');

      // Equivalent already-merged representation produces the exact same digest
      const mergedDigest = computeTransferDigest(from, to, [
        {
          amount: 7n,
          tokenIds: [{ start: 1n, end: 2n }],
          ownershipTimes: [{ start: 100n, end: 200n }]
        }
      ]);
      expect(mergedDigest).toBe(digest);
    });

    it('V4: Uint64 max amount and range endpoints', () => {
      const from = 'Mint';
      const to = 'bb1max000000000000000000000000000000000000';
      const balances = [
        {
          amount: MAX_U64,
          tokenIds: [{ start: MAX_U64_MINUS_1, end: MAX_U64 }],
          ownershipTimes: [{ start: '1', end: MAX_U64 }]
        }
      ];

      const expectedPreimage =
        TRANSFER_DIGEST_DOMAIN_V1 +
        '4:Mint' +
        '42:bb1max000000000000000000000000000000000000' +
        '1:1' +
        '20:18446744073709551615' +
        '1:1' + '20:18446744073709551614' + '20:18446744073709551615' +
        '1:1' + '1:1' + '20:18446744073709551615';

      expect(transferDigestPreimage(from, to, balances)).toBe(expectedPreimage);
      const digest = computeTransferDigest(from, to, balances);
      expect(isValidTransferDigest(digest)).toBe(true);
      expect(digest).toBe('39964a1cd95138a2eb2610124841cd93af7a5487549f2472c2a8a04187fbce67');
    });

    it('V5: L-shaped 2D slab partition invariance across all 5 decompositions', () => {
      const from = 'bb1alice';
      const to = 'bb1bob';
      const A = { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] };
      const B = { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '11', end: '20' }] };
      const C = { amount: '5', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '1', end: '10' }] };

      const decompositions = [
        [A, B, C],
        [A, C, B],
        [C, B, A],
        [
          { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '20' }] },
          { amount: '5', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '1', end: '10' }] }
        ],
        [
          { amount: '5', tokenIds: [{ start: '1', end: '2' }], ownershipTimes: [{ start: '1', end: '10' }] },
          { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '11', end: '20' }] }
        ]
      ];

      const expectedPreimage =
        'BitBadges Transfer Digest v1\n8:bb1alice6:bb1bob1:21:51:11:11:11:12:112:201:51:11:11:21:11:12:10';
      const expectedDigest = '046242f2d16e87280134b0ccefaba4d14b44cea209a3848458ea4912287c605c';

      for (const balances of decompositions) {
        expect(transferDigestPreimage(from, to, balances)).toBe(expectedPreimage);
        const digest = computeTransferDigest(from, to, balances);
        expect(isValidTransferDigest(digest)).toBe(true);
        expect(digest).toBe(expectedDigest);
      }
    });

    it('2D slab partition: U-shape (horizontal vs vertical) and u64::MAX boundary invariance', () => {
      // U-shape: token 1 & 3 over [1..30], token 2 over [11..20]
      const uHorizontal = [
        { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] },
        { amount: '5', tokenIds: [{ start: '3', end: '3' }], ownershipTimes: [{ start: '1', end: '10' }] },
        { amount: '5', tokenIds: [{ start: '1', end: '3' }], ownershipTimes: [{ start: '11', end: '20' }] },
        { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '21', end: '30' }] },
        { amount: '5', tokenIds: [{ start: '3', end: '3' }], ownershipTimes: [{ start: '21', end: '30' }] }
      ];
      const uVertical = [
        { amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '30' }] },
        { amount: '5', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '11', end: '20' }] },
        { amount: '5', tokenIds: [{ start: '3', end: '3' }], ownershipTimes: [{ start: '1', end: '30' }] }
      ];

      expect(transferDigestPreimage('bb1alice', 'bb1bob', uHorizontal)).toBe(
        transferDigestPreimage('bb1alice', 'bb1bob', uVertical)
      );
      expect(computeTransferDigest('bb1alice', 'bb1bob', uHorizontal)).toBe(
        computeTransferDigest('bb1alice', 'bb1bob', uVertical)
      );
      // Verify canonical slab coalescing: [1-3]x[11-20] sorts before ([1-1],[3-3])x([1-10],[21-30])
      expect(transferDigestPreimage('bb1alice', 'bb1bob', uHorizontal)).toBe(
        TRANSFER_DIGEST_DOMAIN_V1 +
          '8:bb1alice' +
          '6:bb1bob' +
          '1:2' +
          '1:5' + '1:1' + '1:1' + '1:3' + '1:1' + '2:11' + '2:20' +
          '1:5' + '1:2' + '1:1' + '1:1' + '1:3' + '1:3' + '1:2' + '1:1' + '2:10' + '2:21' + '2:30'
      );

      // u64::MAX boundary slab test (ensures r.end + 1n never overflows)
      const maxSlabVertical = [
        { amount: '9', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '100', end: MAX_U64 }] },
        { amount: '9', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '100', end: MAX_U64_MINUS_1 }] }
      ];
      const maxSlabHorizontal = [
        { amount: '9', tokenIds: [{ start: '1', end: '2' }], ownershipTimes: [{ start: '100', end: MAX_U64_MINUS_1 }] },
        { amount: '9', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: MAX_U64, end: MAX_U64 }] }
      ];

      expect(transferDigestPreimage('Mint', 'bb1bob', maxSlabVertical)).toBe(
        transferDigestPreimage('Mint', 'bb1bob', maxSlabHorizontal)
      );
      expect(computeTransferDigest('Mint', 'bb1bob', maxSlabVertical)).toBe(
        computeTransferDigest('Mint', 'bb1bob', maxSlabHorizontal)
      );
    });
  });

  describe('Address normalization (0x -> bb1, Mint exact case, uppercase BB1)', () => {
    const sampleBalances = [
      {
        amount: '10',
        tokenIds: [{ start: '1', end: '1' }],
        ownershipTimes: [{ start: '1', end: MAX_U64 }]
      }
    ];

    it('normalizes 0x EVM addresses to lowercase bb1 bech32 for from and to', () => {
      const senderEth = Wallet.createRandom().address;
      const recipientEth = Wallet.createRandom().address;
      const senderBb = convertToCosmosAddress(senderEth);
      const recipientBb = convertToCosmosAddress(recipientEth);

      expect(senderBb.startsWith('bb1')).toBe(true);
      expect(recipientBb.startsWith('bb1')).toBe(true);

      const dFromEth = computeTransferDigest(senderEth, recipientEth, sampleBalances);
      const dFromLowerEth = computeTransferDigest(senderEth.toLowerCase(), recipientEth.toLowerCase(), sampleBalances);
      const dFromUpperPrefixAndBody = computeTransferDigest(senderEth.toUpperCase(), recipientEth.toUpperCase(), sampleBalances);
      const dFromUpperPrefixLowerBody = computeTransferDigest(
        '0X' + senderEth.slice(2).toLowerCase(),
        '0X' + recipientEth.slice(2).toLowerCase(),
        sampleBalances
      );
      const dFromLowerPrefixUpperBody = computeTransferDigest(
        '0x' + senderEth.slice(2).toUpperCase(),
        '0x' + recipientEth.slice(2).toUpperCase(),
        sampleBalances
      );
      const dFromBb = computeTransferDigest(senderBb, recipientBb, sampleBalances);
      const dFromUpperBb = computeTransferDigest(senderBb.toUpperCase(), recipientBb.toUpperCase(), sampleBalances);

      expect(dFromEth).toBe(dFromBb);
      expect(dFromLowerEth).toBe(dFromBb);
      expect(dFromUpperPrefixAndBody).toBe(dFromBb);
      expect(dFromUpperPrefixLowerBody).toBe(dFromBb);
      expect(dFromLowerPrefixUpperBody).toBe(dFromBb);
      expect(dFromUpperBb).toBe(dFromBb);

      // Ensure uppercase 0X... never collides with the empty-bytes bech32 encoding (bb10d0efl)
      expect(transferDigestPreimage(senderEth.toUpperCase(), recipientEth.toUpperCase(), sampleBalances)).not.toContain('bb10d0efl');
      expect(
        transferDigestPreimage('0X' + senderEth.slice(2).toLowerCase(), '0X' + recipientEth.slice(2).toLowerCase(), sampleBalances)
      ).not.toContain('bb10d0efl');

      // Mint -> 0x recipient matches Mint -> bb1 recipient
      expect(computeTransferDigest('Mint', recipientEth, sampleBalances)).toBe(
        computeTransferDigest('Mint', recipientBb, sampleBalances)
      );
    });

    it('rejects wrong-case Mint and malformed/empty addresses', () => {
      const validTo = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
      for (const bad of ['', 'mint', 'MINT', 'All', 'cosmos1abc', '0x1234', 'Bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu']) {
        expect(() => computeTransferDigest(bad, validTo, sampleBalances)).toThrow();
        expect(() => computeTransferDigest('Mint', bad, sampleBalances)).toThrow();
      }
    });
  });

  describe('scalingMultiplier option', () => {
    it('scales balance amounts before canonicalization and matches pre-scaled balances byte-for-byte', () => {
      const from = 'Mint';
      const to = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
      const baseBalances = [
        {
          amount: '10',
          tokenIds: [{ start: '1', end: '3' }],
          ownershipTimes: [{ start: '1', end: MAX_U64 }]
        },
        {
          amount: '5',
          tokenIds: [{ start: '4', end: '4' }],
          ownershipTimes: [{ start: '1', end: '100' }]
        }
      ];
      const scaledBalances = [
        {
          amount: '30',
          tokenIds: [{ start: '1', end: '3' }],
          ownershipTimes: [{ start: '1', end: MAX_U64 }]
        },
        {
          amount: '15',
          tokenIds: [{ start: '4', end: '4' }],
          ownershipTimes: [{ start: '1', end: '100' }]
        }
      ];

      const expected = computeTransferDigest(from, to, scaledBalances);
      expect(computeTransferDigest(from, to, baseBalances, { scalingMultiplier: 3 })).toBe(expected);
      expect(computeTransferDigest(from, to, baseBalances, { scalingMultiplier: 3n })).toBe(expected);
      expect(computeTransferDigest(from, to, baseBalances, { scalingMultiplier: '3' })).toBe(expected);
      expect(computeTransferDigest(from, to, baseBalances, { scalingMultiplier: '1' })).toBe(
        computeTransferDigest(from, to, baseBalances)
      );
    });

    it('rejects zero, negative, or non-integer scalingMultiplier', () => {
      const to = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
      const bal = [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] }];
      for (const bad of [0, 0n, '0', -1, -2n, '-1', 1.5, 'abc']) {
        expect(() => computeTransferDigest('Mint', to, bal, { scalingMultiplier: bad as any })).toThrow();
      }
    });
  });

  describe('Algebraic canonicalization, non-mutation, and mutation sensitivity', () => {
    it('reduces overlapping balance entries by summing amounts and does not mutate input', () => {
      const from = 'bb1alice0000000000000000000000000000000000';
      const to = 'bb1bob000000000000000000000000000000000000';
      const input = [
        { amount: '4', tokenIds: [{ start: '1', end: '2' }], ownershipTimes: [{ start: '10', end: '20' }] },
        { amount: '3', tokenIds: [{ start: '1', end: '2' }], ownershipTimes: [{ start: '10', end: '20' }] }
      ];
      const snapshot = JSON.stringify(input);

      const summed = computeTransferDigest(from, to, input);
      const combined = computeTransferDigest(from, to, [
        { amount: '7', tokenIds: [{ start: '1', end: '2' }], ownershipTimes: [{ start: '10', end: '20' }] }
      ]);

      expect(summed).toBe(combined);
      expect(JSON.stringify(input)).toBe(snapshot);
    });

    it('changes digest on any mutation to from, to, amount, tokenIds, or ownershipTimes', () => {
      const from = 'bb1alice0000000000000000000000000000000000';
      const to = 'bb1bob000000000000000000000000000000000000';
      const base = [{ amount: '10', tokenIds: [{ start: '1', end: '5' }], ownershipTimes: [{ start: '100', end: '200' }] }];
      const baseDigest = computeTransferDigest(from, to, base);

      expect(computeTransferDigest('Mint', to, base)).not.toBe(baseDigest);
      expect(computeTransferDigest(from, 'bb1carol0000000000000000000000000000000000', base)).not.toBe(baseDigest);
      expect(computeTransferDigest(from, to, [{ ...base[0], amount: '11' }])).not.toBe(baseDigest);
      expect(computeTransferDigest(from, to, [{ ...base[0], tokenIds: [{ start: '1', end: '6' }] }])).not.toBe(baseDigest);
      expect(computeTransferDigest(from, to, [{ ...base[0], ownershipTimes: [{ start: '100', end: '201' }] }])).not.toBe(baseDigest);
    });

    it('rejects empty/all-zero balances and inverted ranges', () => {
      const to = 'bb1bob000000000000000000000000000000000000';
      expect(() => computeTransferDigest('Mint', to, [])).toThrow(/empty balances/);
      expect(() =>
        computeTransferDigest('Mint', to, [
          { amount: '0', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] }
        ])
      ).toThrow(/empty balances/);
      expect(() =>
        computeTransferDigest('Mint', to, [
          { amount: '1', tokenIds: [{ start: '5', end: '2' }], ownershipTimes: [{ start: '1', end: '10' }] }
        ])
      ).toThrow(/invalid tokenIds range/);
      expect(() =>
        computeTransferDigest('Mint', to, [
          { amount: '1', tokenIds: [{ start: '1', end: '2' }], ownershipTimes: [{ start: '20', end: '10' }] }
        ])
      ).toThrow(/invalid ownershipTimes range/);
    });
  });

  describe('isValidTransferDigest & assertValidTransferDigest', () => {
    it('accepts strict 64-char lowercase hex and rejects everything else', () => {
      const valid = '7229a6b9878e453551748225a8aa57394d5eaf28e7604d2aab64821e3acb8c22';
      expect(isValidTransferDigest(valid)).toBe(true);
      expect(() => assertValidTransferDigest(valid)).not.toThrow();

      const invalid = [
        '',
        valid.slice(0, 63),
        valid + '0',
        valid.toUpperCase(),
        '0x' + valid,
        'g'.repeat(64),
        ' '.repeat(64),
        null as any,
        undefined as any,
        123 as any
      ];
      for (const bad of invalid) {
        expect(isValidTransferDigest(bad)).toBe(false);
        expect(() => assertValidTransferDigest(bad)).toThrow();
      }
    });
  });
});

describe('Payload-bound proto, SDK classes, MsgCastVote, queries, and audit/validation parity', () => {
  const sampleDigest = '7229a6b9878e453551748225a8aa57394d5eaf28e7604d2aab64821e3acb8c22';

  it('round-trips ETHSignatureChallenge.bindTransferPayload (field 6) preserving legacy bytes when omitted', () => {
    const legacy = new ETHSignatureChallenge({
      signer: '0x000000000000000000000000000000000000dEaD',
      challengeTrackerId: 'ch-1',
      uri: '',
      customData: ''
    });
    expect(legacy.bindTransferPayload).toBeUndefined();
    expect(legacy.toProto().bindTransferPayload).toBe(false);
    expect(ETHSignatureChallenge.fromProto(protoChallenges.ETHSignatureChallenge.fromBinary(legacy.toProto().toBinary())).equals(legacy)).toBe(true);

    const bound = new ETHSignatureChallenge({
      signer: '0x000000000000000000000000000000000000dEaD',
      challengeTrackerId: 'ch-1',
      uri: 'ipfs://ch',
      customData: 'bound',
      bindTransferPayload: true
    });
    const protoMsg = bound.toProto();
    expect(protoMsg.bindTransferPayload).toBe(true);
    const decoded = ETHSignatureChallenge.fromProto(protoChallenges.ETHSignatureChallenge.fromBinary(protoMsg.toBinary()));
    expect(decoded.bindTransferPayload).toBe(true);
    expect(decoded.equals(bound)).toBe(true);
    expect(bound.clone().bindTransferPayload).toBe(true);
    expect(bound.convert(Stringify).bindTransferPayload).toBe(true);
  });

  it('round-trips VotingChallenge.bindTransferPayload (field 8) and ApprovalCriteria variants', () => {
    const vc = new VotingChallenge<bigint>({
      proposalId: 'prop-bound',
      quorumThreshold: 60n,
      voters: [{ address: 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu', weight: 100n }],
      resetAfterExecution: true,
      delayAfterQuorum: 5000n,
      bindTransferPayload: true
    });

    const protoVc = vc.toProto();
    expect(protoVc.bindTransferPayload).toBe(true);
    const decodedVc = VotingChallenge.fromProto(protoChallenges.VotingChallenge.fromBinary(protoVc.toBinary()), BigIntify);
    expect(decodedVc.bindTransferPayload).toBe(true);
    expect(decodedVc.quorumThreshold).toBe(60n);
    expect(decodedVc.delayAfterQuorum).toBe(5000n);
    expect(vc.convert(Stringify).bindTransferPayload).toBe(true);

    // Unbound omits bindTransferPayload on fromProto
    const unboundProto = new protoChallenges.VotingChallenge({
      proposalId: 'prop-unbound',
      quorumThreshold: '50'
    });
    expect(VotingChallenge.fromProto(unboundProto, Stringify).bindTransferPayload).toBeUndefined();

    // All three ApprovalCriteria classes preserve bindTransferPayload through toProto/fromProto
    for (const CriteriaClass of [ApprovalCriteria, IncomingApprovalCriteria, OutgoingApprovalCriteria] as const) {
      const crit = new CriteriaClass<bigint>({
        votingChallenges: [vc],
        ethSignatureChallenges: [
          new ETHSignatureChallenge({
            signer: '0x000000000000000000000000000000000000dEaD',
            challengeTrackerId: 'eth-bound',
            uri: '',
            customData: '',
            bindTransferPayload: true
          })
        ]
      });
      const protoMsg = crit.toProto();
      const restored = (CriteriaClass as any).fromProto((protoMsg.constructor as any).fromBinary(protoMsg.toBinary()), BigIntify);
      expect(restored.votingChallenges?.[0].bindTransferPayload).toBe(true);
      expect(restored.ethSignatureChallenges?.[0].bindTransferPayload).toBe(true);
    }
  });

  it('round-trips VoteProof.transferDigest (field 5)', () => {
    const vp = new VoteProof<bigint>({
      proposalId: 'prop-1',
      voter: 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu',
      yesWeight: 100n,
      votedAt: 1700000000000n,
      transferDigest: sampleDigest
    });
    const decoded = VoteProof.fromProto(protoChallenges.VoteProof.fromBinary(vp.toProto().toBinary()), BigIntify);
    expect(decoded.transferDigest).toBe(sampleDigest);
    expect(decoded.yesWeight).toBe(100n);
    expect(vp.convert(Stringify).transferDigest).toBe(sampleDigest);

    const unbound = VoteProof.fromProto(
      new protoChallenges.VoteProof({ proposalId: 'p', voter: 'bb1a', yesWeight: '100' }),
      Stringify
    );
    expect(unbound.transferDigest).toBeUndefined();
  });

  it('round-trips MsgCastVote.transferDigest (field 8), toBech32Addresses, fromJson, and validateTransaction', () => {
    const ethVoter = Wallet.createRandom().address;
    const bbVoter = convertToCosmosAddress(ethVoter);

    const msg = new MsgCastVote({
      creator: ethVoter,
      collectionId: '42',
      approvalLevel: 'collection',
      approverAddress: '',
      approvalId: 'app-1',
      proposalId: 'prop-1',
      yesWeight: '100',
      transferDigest: sampleDigest
    });

    const bech32Msg = msg.toBech32Addresses('bb');
    expect(bech32Msg.creator).toBe(bbVoter);
    expect(bech32Msg.transferDigest).toBe(sampleDigest);

    const protoMsg = bech32Msg.toProto();
    expect(protoMsg.transferDigest).toBe(sampleDigest);
    const decodedProto = protoTx.MsgCastVote.fromBinary(protoMsg.toBinary());
    expect(decodedProto.transferDigest).toBe(sampleDigest);

    const decodedSdk = MsgCastVote.fromProto(decodedProto);
    expect(decodedSdk.transferDigest).toBe(sampleDigest);

    const jsonRoundTrip = MsgCastVote.fromJson(protoMsg.toJson());
    expect(jsonRoundTrip.transferDigest).toBe(sampleDigest);

    const fromDispatcher = encodeTokenizationMsgFromJson({
      typeUrl: '/tokenization.MsgCastVote',
      value: {
        creator: bbVoter,
        collectionId: '42',
        approvalLevel: 'collection',
        approverAddress: '',
        approvalId: 'app-1',
        proposalId: 'prop-1',
        yesWeight: '100',
        transferDigest: sampleDigest
      }
    }) as protoTx.MsgCastVote;
    expect(fromDispatcher.transferDigest).toBe(sampleDigest);

    // Unbound MsgCastVote omits transferDigest
    const unbound = MsgCastVote.fromProto(
      new protoTx.MsgCastVote({
        creator: bbVoter,
        collectionId: '42',
        approvalLevel: 'collection',
        approvalId: 'app-1',
        proposalId: 'prop-1',
        yesWeight: '100'
      })
    );
    expect(unbound.transferDigest).toBeUndefined();

    // validateTransaction accepts valid & omitted transferDigest and rejects malformed digest
    expect(
      validateTransaction({
        messages: [
          {
            typeUrl: '/tokenization.MsgCastVote',
            value: {
              creator: bbVoter,
              collectionId: '42',
              approvalLevel: 'collection',
              approverAddress: '',
              approvalId: 'app-1',
              proposalId: 'prop-1',
              yesWeight: '100',
              transferDigest: sampleDigest
            }
          }
        ]
      }).valid
    ).toBe(true);

    const invalidRes = validateTransaction({
      messages: [
        {
          typeUrl: '/tokenization.MsgCastVote',
          value: {
            creator: bbVoter,
            collectionId: '42',
            approvalLevel: 'collection',
            approverAddress: '',
            approvalId: 'app-1',
            proposalId: 'prop-1',
            yesWeight: '100',
            transferDigest: 'NOT_A_VALID_DIGEST'
          }
        }
      ]
    });
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.issues.some((i) => i.path?.endsWith('.transferDigest'))).toBe(true);
  });

  it('forwards optional transferDigest in QueryGetVoteRequest (field 7), QueryGetVotesRequest (field 6), and REST helpers', () => {
    const approverAddr = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
    const userLevelVoteParams = {
      collectionId: '1',
      approvalLevel: 'outgoing',
      approverAddress: approverAddr,
      approvalId: 'app-1',
      proposalId: 'prop-1',
      voterAddress: approverAddr
    };
    const collectionLevelVoteParams = {
      collectionId: '1',
      approvalLevel: 'collection',
      approverAddress: '',
      approvalId: 'app-1',
      proposalId: 'prop-1',
      voterAddress: approverAddr
    };

    expect(generateEndpointGetVote(userLevelVoteParams)).toBe(
      `/bitbadges/bitbadgeschain/tokenization/get_vote/1/outgoing/${approverAddr}/app-1/prop-1/${approverAddr}`
    );
    expect(generateEndpointGetVote({ ...userLevelVoteParams, transferDigest: sampleDigest })).toBe(
      `/bitbadges/bitbadgeschain/tokenization/get_vote/1/outgoing/${approverAddr}/app-1/prop-1/${approverAddr}?transferDigest=${sampleDigest}`
    );

    expect(generateEndpointGetVotes(userLevelVoteParams)).toBe(
      `/bitbadges/bitbadgeschain/tokenization/get_votes/1/outgoing/${approverAddr}/app-1/prop-1`
    );
    expect(generateEndpointGetVotes({ ...userLevelVoteParams, transferDigest: sampleDigest })).toBe(
      `/bitbadges/bitbadgeschain/tokenization/get_votes/1/outgoing/${approverAddr}/app-1/prop-1?transferDigest=${sampleDigest}`
    );

    // Empty approverAddress (collection-level) must throw on REST path helpers and direct callers to gRPC/ABCI builders
    expect(() => generateEndpointGetVote(collectionLevelVoteParams)).toThrow(/buildQueryGetVoteRequest/);
    expect(() => generateEndpointGetVote({ ...collectionLevelVoteParams, approverAddress: undefined })).toThrow(/buildQueryGetVoteRequest/);
    expect(() => generateEndpointGetVotes(collectionLevelVoteParams)).toThrow(/buildQueryGetVotesRequest/);
    expect(() => generateEndpointGetVotes({ ...collectionLevelVoteParams, approverAddress: undefined })).toThrow(/buildQueryGetVotesRequest/);

    // Protobuf request builders support both empty (collection-level) and non-empty approverAddress
    const getVoteReq = buildQueryGetVoteRequest({ ...collectionLevelVoteParams, transferDigest: sampleDigest });
    expect(protoQuery.QueryGetVoteRequest.fromBinary(getVoteReq.toBinary()).transferDigest).toBe(sampleDigest);
    expect(protoQuery.QueryGetVoteRequest.fromBinary(getVoteReq.toBinary()).approverAddress).toBe('');

    const getVotesReq = buildQueryGetVotesRequest({ ...collectionLevelVoteParams, transferDigest: sampleDigest });
    expect(protoQuery.QueryGetVotesRequest.fromBinary(getVotesReq.toBinary()).transferDigest).toBe(sampleDigest);
    expect(protoQuery.QueryGetVotesRequest.fromBinary(getVotesReq.toBinary()).approverAddress).toBe('');

    expect(() => generateEndpointGetVote({ ...userLevelVoteParams, transferDigest: 'bad' })).toThrow();
    expect(() => generateEndpointGetVotes({ ...userLevelVoteParams, transferDigest: 'bad' })).toThrow();
    expect(() => buildQueryGetVoteRequest({ ...collectionLevelVoteParams, transferDigest: 'bad' })).toThrow();
    expect(() => buildQueryGetVotesRequest({ ...collectionLevelVoteParams, transferDigest: 'bad' })).toThrow();
  });

  it('flags payload-bound approvals in auditCollection approvalSummary', () => {
    const audit = auditCollection({
      collection: {
        collectionId: '0',
        collectionApprovals: [
          {
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: 'All',
            approvalId: 'bound-mint',
            transferTimes: [{ start: '1', end: MAX_U64 }],
            tokenIds: [{ start: '1', end: '1' }],
            ownershipTimes: [{ start: '1', end: MAX_U64 }],
            version: '0',
            approvalCriteria: {
              votingChallenges: [
                {
                  proposalId: 'prop-1',
                  quorumThreshold: '50',
                  voters: [{ address: 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu', weight: '100' }],
                  bindTransferPayload: true
                }
              ]
            }
          }
        ]
      }
    });
    expect(audit.success).toBe(true);
    expect(audit.approvalSummary[0]).toContain('payload-bound');
  });
});
