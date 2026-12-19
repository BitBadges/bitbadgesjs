/**
 * add_transfer — Append a MsgTransferTokens to the session.
 *
 * Used for auto-mint flows: after building the collection (messages[0]),
 * append transfer messages to mint tokens to specific addresses on creation.
 *
 * The transfer's collectionId is set to "0" (references the just-created collection).
 * The creator is automatically set from the session's creator address.
 */
import { z } from 'zod';
import { addTransfer } from '../../session/sessionState.js';
import { ensureBb1 } from '../../sdk/addressUtils.js';

const MAX_UINT64 = '18446744073709551615';

const UintRangeSchema = z.object({
  start: z.string().describe('Start of range (string number).'),
  end: z.string().describe('End of range (string number). Use "18446744073709551615" for max.')
});

const BalanceSchema = z.object({
  amount: z.string().describe('Amount as string (e.g., "1", "1000000")'),
  tokenIds: z.array(UintRangeSchema).describe('Token ID ranges to transfer'),
  ownershipTimes: z.array(UintRangeSchema).optional()
    .default([{ start: '1', end: MAX_UINT64 }])
    .describe('Ownership time ranges. Default: forever.')
});

const PrecalculationOptionsSchema = z.object({
  overrideTimestamp: z.string().optional().describe('Optional UNIX ms timestamp override for precalculation.'),
  tokenIdsOverride: z.array(UintRangeSchema).optional().describe('Optional token ID ranges overriding predetermined token IDs.'),
  scalingMultiplier: z.string().optional().describe('Optional multiplier when allowAmountScaling is enabled on the approval.')
});

const PrecalculateBalancesFromApprovalSchema = z.object({
  approvalId: z.string().describe('The approvalId with predeterminedBalances to precalculate balances from.'),
  approverAddress: z.string().optional().default('').describe('Approver address (empty string "" for collection-level approvals).'),
  approvalLevel: z.string().optional().describe('Approval level: "collection" (default), "incoming", or "outgoing".'),
  version: z.string().optional().describe('Approval version. Default "0" (a just-created collection).'),
  precalculationOptions: PrecalculationOptionsSchema.optional().describe('Optional precalculation overrides (e.g., scalingMultiplier).')
});

const TransferSchema = z.object({
  from: z.string().describe('Sender address (bb1... or 0x...). Use "Mint" to mint new tokens.'),
  toAddresses: z.array(z.string()).describe('Recipient addresses (bb1... or 0x...).'),
  balances: z.array(BalanceSchema).optional().default([])
    .describe('What to transfer: amount × tokenIds × ownershipTimes. Required unless precalculateBalancesFromApproval is set (when set, balances may be omitted or []).'),
  precalculateBalancesFromApproval: PrecalculateBalancesFromApprovalSchema.optional()
    .describe('Delegate balance computation to an approval with predeterminedBalances. When set, balances may be omitted or [].'),
  prioritizedApprovals: z.array(z.object({
    approvalId: z.string().describe('The approvalId from the collection that authorizes this transfer.'),
    approverAddress: z.string().optional().default('').describe('Address of the approver. Usually empty string for collection-level approvals.'),
    approvalLevel: z.string().optional().describe('Approval level: "collection" (default), "incoming", or "outgoing".'),
    version: z.string().optional().describe('Approval version. Default "0" (a just-created collection).')
  })).optional().default([]).describe('Which approval(s) to use. Required for minting — reference the mint approval by ID.'),
  merkleProofs: z.array(z.any()).optional().default([]),
  memo: z.string().optional().default('')
}).refine(
  (t) => t.balances.length > 0 || Boolean(t.precalculateBalancesFromApproval),
  { message: 'Each transfer must provide either non-empty balances or precalculateBalancesFromApproval.' }
);

export const addTransferSchema = z.object({
  sessionId: z.string().optional().describe('Session ID. Omit for default session.'),
  transfers: z.array(TransferSchema).min(1)
    .describe('Array of transfers. Each transfer specifies from/to/balances and which approval to use.')
});

export type AddTransferInput = z.infer<typeof addTransferSchema>;

export const addTransferTool = {
  name: 'add_transfer',
  description: 'Append a MsgTransferTokens to the session (after the collection message). Use this for auto-mint: mint tokens to specific addresses at creation time. The collectionId is automatically set to "0" (the just-created collection). Requires a matching mint approval in the collection.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      sessionId: { type: 'string', description: 'Session ID. Omit for default session.' },
      transfers: {
        type: 'array',
        description: 'Array of transfers. Each specifies from/to/balances and which approval to use.',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Sender. Use "Mint" to mint new tokens.' },
            toAddresses: { type: 'array', items: { type: 'string' }, description: 'Recipient addresses (bb1... or 0x...).' },
            balances: {
              type: 'array',
              description: 'What to transfer: amount × tokenIds × ownershipTimes. Required unless precalculateBalancesFromApproval is set (may be omitted or [] when precalculating).',
              items: {
                type: 'object',
                properties: {
                  amount: { type: 'string' },
                  tokenIds: { type: 'array', items: { type: 'object', properties: { start: { type: 'string' }, end: { type: 'string' } }, required: ['start', 'end'] } },
                  ownershipTimes: { type: 'array', items: { type: 'object', properties: { start: { type: 'string' }, end: { type: 'string' } }, required: ['start', 'end'] } }
                },
                required: ['amount', 'tokenIds']
              }
            },
            precalculateBalancesFromApproval: {
              type: 'object',
              description: 'Compute balances on-chain from an approval with predeterminedBalances. When provided, balances may be omitted or [].',
              properties: {
                approvalId: { type: 'string' },
                approverAddress: { type: 'string', description: 'Default "" for collection-level approvals.' },
                approvalLevel: { type: 'string', description: 'Default "collection".' },
                version: { type: 'string', description: 'Default "0".' },
                precalculationOptions: {
                  type: 'object',
                  properties: {
                    overrideTimestamp: { type: 'string' },
                    tokenIdsOverride: { type: 'array', items: { type: 'object', properties: { start: { type: 'string' }, end: { type: 'string' } }, required: ['start', 'end'] } },
                    scalingMultiplier: { type: 'string' }
                  }
                }
              },
              required: ['approvalId']
            },
            prioritizedApprovals: {
              type: 'array',
              description: 'Which approval(s) authorize this transfer. For minting, reference the mint approval ID.',
              items: {
                type: 'object',
                properties: {
                  approvalId: { type: 'string' },
                  approverAddress: { type: 'string' },
                  approvalLevel: { type: 'string', description: 'Default "collection".' },
                  version: { type: 'string', description: 'Default "0".' }
                },
                required: ['approvalId']
              }
            },
            memo: { type: 'string' }
          },
          required: ['from', 'toAddresses']
        }
      }
    },
    required: ['transfers']
  }
};

export function handleAddTransfer(input: Record<string, any>): Record<string, any> {
  try {
    const parsed = addTransferSchema.parse(input);

    const transferValue = {
      transfers: parsed.transfers.map((t) => {
        const precalc = t.precalculateBalancesFromApproval
          ? {
              approvalId: t.precalculateBalancesFromApproval.approvalId,
              approvalLevel: t.precalculateBalancesFromApproval.approvalLevel || 'collection',
              approverAddress: t.precalculateBalancesFromApproval.approverAddress
                ? ensureBb1(t.precalculateBalancesFromApproval.approverAddress)
                : '',
              version: t.precalculateBalancesFromApproval.version ?? '0',
              ...(t.precalculateBalancesFromApproval.precalculationOptions
                ? { precalculationOptions: t.precalculateBalancesFromApproval.precalculationOptions }
                : {})
            }
          : undefined;

        return {
          from: t.from === 'Mint' ? 'Mint' : ensureBb1(t.from),
          toAddresses: t.toAddresses.map((a: string) => ensureBb1(a)),
          balances: t.balances,
          ...(precalc ? { precalculateBalancesFromApproval: precalc } : {}),
          // The chain decodes `version` as a required Uint and `approvalLevel`
          // as the approval scope; the JSON-arg chain-binary path
          // (`bb deploy --with-keyring`) rejects the transfer with
          // "version is uninitialized" when they are omitted.
          prioritizedApprovals: (t.prioritizedApprovals || []).map((p: Record<string, any>) => ({
            approvalId: p.approvalId,
            approvalLevel: p.approvalLevel || 'collection',
            approverAddress: p.approverAddress ?? '',
            version: p.version ?? '0'
          })),
          merkleProofs: t.merkleProofs || [],
          memo: t.memo || ''
        };
      })
    };

    const { index } = addTransfer(parsed.sessionId, transferValue);

    return {
      success: true,
      messageIndex: index,
      note: `Added MsgTransferTokens at messages[${index}]. CollectionId set to "0" (references the collection being created in messages[0]).`
    };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
