/**
 * Standalone import test verifying side-effect-free `google.protobuf.Any`
 * unpacking and stripping in `protocolVersion.ts` WITHOUT importing
 * `objectConverter.ts`, `transactions/`, `eip712/`, or the root package barrel.
 */
import { Any } from '@bufbuild/protobuf';
import {
  CHAIN_PROTOCOL_V36,
  ProtocolVersionError,
  assertProtocolCompatible,
  findUnsupportedProtocolFields,
  sanitizeForProtocolVersion
} from '../protocolVersion.js';
import { MsgExec } from '../../proto/cosmos/authz/v1beta1/tx_pb.js';
import { MsgCastVote } from '../../proto/tokenization/tx_pb.js';

describe('protocolVersion standalone side-effect-free Any unpacking', () => {
  const SAMPLE_ADDRESS = 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue';
  const SAMPLE_DIGEST = 'a'.repeat(64);

  it('unpacks, rejects, and strips MsgExec(Any(MsgCastVote)) without importing objectConverter', () => {
    const vote = new MsgCastVote({
      creator: SAMPLE_ADDRESS,
      collectionId: '1',
      approvalLevel: 'collection',
      approverAddress: '',
      approvalId: 'vote-1',
      proposalId: 'prop-1',
      yesWeight: '100',
      transferDigest: SAMPLE_DIGEST
    });

    const msgExec = new MsgExec({
      grantee: SAMPLE_ADDRESS,
      msgs: [Any.pack(vote)]
    });

    const violations = findUnsupportedProtocolFields(msgExec, CHAIN_PROTOCOL_V36);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      protoField: 'MsgCastVote.transferDigest',
      featureId: 'payloadBoundChallenges',
      fieldPath: 'msgs[0].value.transferDigest',
      targetVersion: 36,
      requiredVersion: 37
    });

    expect(() => assertProtocolCompatible(msgExec, CHAIN_PROTOCOL_V36)).toThrow(ProtocolVersionError);

    const sanitized = sanitizeForProtocolVersion(msgExec, CHAIN_PROTOCOL_V36);
    expect(findUnsupportedProtocolFields(sanitized, CHAIN_PROTOCOL_V36)).toEqual([]);
    expect(MsgCastVote.fromBinary(sanitized.msgs[0].value).transferDigest).toBe('');
    // Original unmutated
    expect(MsgCastVote.fromBinary(msgExec.msgs[0].value).transferDigest).toBe(SAMPLE_DIGEST);
  });
});
