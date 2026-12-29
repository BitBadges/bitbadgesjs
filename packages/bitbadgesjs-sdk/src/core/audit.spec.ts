import { auditCollection } from './audit';

const FOREVER = [{ start: '1', end: '18446744073709551615' }];

/** A CollectionApprovalPermission covering every scope field the proto defines, forbidden forever. */
const blanketLock = {
  fromListId: 'All',
  toListId: 'All',
  initiatedByListId: 'All',
  transferTimes: FOREVER,
  tokenIds: FOREVER,
  ownershipTimes: FOREVER,
  approvalId: 'All',
  permanentlyPermittedTimes: [],
  permanentlyForbiddenTimes: FOREVER
};

const transferApproval = {
  approvalId: 'transfer',
  fromListId: 'AllWithoutMint',
  toListId: 'All',
  initiatedByListId: 'All',
  transferTimes: FOREVER,
  tokenIds: FOREVER,
  ownershipTimes: FOREVER,
  approvalCriteria: {}
};

function collectionWith(canUpdateCollectionApprovals: unknown[]) {
  return {
    collectionApprovals: [transferApproval],
    collectionPermissions: { canUpdateCollectionApprovals },
    validTokenIds: FOREVER
  };
}

describe('auditCollection: canUpdateCollectionApprovals blanket lock', () => {
  const title = 'Post-mint transfer approvals can be modified';

  it('flags neutral permissions as mutable transferability', () => {
    const result = auditCollection({ collection: collectionWith([]) });
    expect(result.findings.some((f) => f.title === title)).toBe(true);
  });

  it('recognises a full-scope forever lock built from the proto fields only', () => {
    // The permission proto has no amountTrackerId / challengeTrackerId. A lock
    // that sets every real scope field to its wildcard must count as blanket.
    const result = auditCollection({ collection: collectionWith([blanketLock]) });
    expect(result.findings.some((f) => f.title === title)).toBe(false);
  });

  it('does not treat a Mint-scoped lock as blanket', () => {
    const result = auditCollection({ collection: collectionWith([{ ...blanketLock, fromListId: 'Mint' }]) });
    expect(result.findings.some((f) => f.title === title)).toBe(true);
  });
});

describe('auditCollection: scoped locks decide mutability per flow', () => {
  const mintTitle = 'Mint approvals can be modified — UNLIMITED SUPPLY RISK';
  const mintApproval = { ...transferApproval, approvalId: 'mint', fromListId: 'Mint' };
  const collection = (canUpdateCollectionApprovals: unknown[]) => ({
    collectionApprovals: [mintApproval, transferApproval],
    collectionPermissions: { canUpdateCollectionApprovals },
    validTokenIds: FOREVER
  });

  it('a transfer-scoped lock leaves the mint approval mutable', () => {
    const result = auditCollection({ collection: collection([{ ...blanketLock, fromListId: 'AllWithoutMint' }]) });
    expect(result.findings.some((f) => f.title === mintTitle)).toBe(true);
  });

  it('a Mint-scoped lock silences the mint finding only', () => {
    const result = auditCollection({ collection: collection([{ ...blanketLock, fromListId: 'Mint' }]) });
    expect(result.findings.some((f) => f.title === mintTitle)).toBe(false);
    expect(result.findings.some((f) => f.title === 'Post-mint transfer approvals can be modified')).toBe(true);
  });
});

describe('auditCollection: Address List standard-aware uncapped mint rule (BB-555)', () => {
  const MANAGER = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';
  const baseMintApproval = {
    approvalId: 'manager-add',
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: MANAGER,
    transferTimes: FOREVER,
    tokenIds: [{ start: '1', end: '1' }],
    ownershipTimes: FOREVER,
    approvalCriteria: { overridesFromOutgoingApprovals: true }
  };

  function makeCol(overrides: { standards?: string[]; approval?: Record<string, unknown> } = {}) {
    return {
      standards: overrides.standards ?? ['Address List'],
      validTokenIds: [{ start: '1', end: '1' }],
      collectionPermissions: { canUpdateCollectionApprovals: [blanketLock] },
      collectionApprovals: [{ ...baseMintApproval, ...(overrides.approval ?? {}) }]
    };
  }

  it('downgrades canonical manager-restricted Address List mint approval to warning with trust assumption', () => {
    const result = auditCollection({ collection: makeCol() });
    const finding = result.findings.find((f) => f.title === 'Mint approval "manager-add" has no supply limits');
    expect(finding).toBeDefined();
    expect(finding?.severity).toBe('warning');
    expect(finding?.detail).toMatch(/Trust assumption/i);
    expect(finding?.detail).toContain(MANAGER);
  });

  it('keeps severity critical for non-Address-List collections', () => {
    const result = auditCollection({ collection: makeCol({ standards: ['NFTs'] }) });
    const finding = result.findings.find((f) => f.title === 'Mint approval "manager-add" has no supply limits');
    expect(finding?.severity).toBe('critical');
  });

  it('keeps severity critical when Address List mint approval allows public (All) initiation', () => {
    const result = auditCollection({ collection: makeCol({ approval: { initiatedByListId: 'All' } }) });
    const finding = result.findings.find((f) => f.title === 'Mint approval "manager-add" has no supply limits');
    expect(finding?.severity).toBe('critical');
  });

  it.each([
    'AllWithMint',
    'AllWithoutMint',
    '!(Mint)',
    '!None',
    `!${MANAGER}`,
    '!Mint',
    'Mint',
    'None',
    'custom-list-id',
    ''
  ])('keeps severity critical for non-explicit-whitelist initiatedByListId %j', (initiatedByListId) => {
    const result = auditCollection({ collection: makeCol({ approval: { initiatedByListId } }) });
    const finding = result.findings.find((f) => f.title === 'Mint approval "manager-add" has no supply limits');
    expect(finding?.severity).toBe('critical');
  });

  it('keeps severity critical for multi-standard collections declaring Address List alongside another standard', () => {
    const result = auditCollection({
      collection: makeCol({ standards: ['Address List', 'Fungible Tokens'] })
    });
    const finding = result.findings.find((f) => f.title === 'Mint approval "manager-add" has no supply limits');
    expect(finding?.severity).toBe('critical');
  });

  it('keeps severity critical when Address List mint approval covers non-token-1 range', () => {
    const result = auditCollection({
      collection: makeCol({ approval: { tokenIds: [{ start: '1', end: '10' }] } })
    });
    const finding = result.findings.find((f) => f.title === 'Mint approval "manager-add" has no supply limits');
    expect(finding?.severity).toBe('critical');
  });
});

describe('auditCollection: first-match-wins & full-scope permission evaluation', () => {
  const USER = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';
  const BACKING_DENOM = 'ubadge';
  const mintTitle = 'Mint approvals can be modified — UNLIMITED SUPPLY RISK';
  const backingTitle = 'Backing approvals can be modified — UNLIMITED SUPPLY RISK';
  const transferTitle = 'Post-mint transfer approvals can be modified';
  const tokenIdsTitle = 'Token ID creation is not locked';

  const mintApproval = { ...transferApproval, approvalId: 'mint', fromListId: 'Mint' };
  const permittedBlanket = {
    ...blanketLock,
    permanentlyPermittedTimes: FOREVER,
    permanentlyForbiddenTimes: []
  };
  const neutralBlanket = {
    ...blanketLock,
    permanentlyPermittedTimes: [],
    permanentlyForbiddenTimes: []
  };

  it('enforces first-match-wins on bare action permissions (canUpdateManager)', () => {
    const permittedFirst = auditCollection({
      collection: {
        manager: USER,
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateManager: [
            { permanentlyPermittedTimes: FOREVER, permanentlyForbiddenTimes: [] },
            { permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER }
          ]
        }
      }
    });
    expect(permittedFirst.permissionSummary.canUpdateManager).toBe('PERMITTED');
    expect(permittedFirst.findings.some((f) => f.title === 'Manager can be changed permanently')).toBe(true);

    const neutralFirst = auditCollection({
      collection: {
        manager: USER,
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateManager: [
            { permanentlyPermittedTimes: [], permanentlyForbiddenTimes: [] },
            { permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER }
          ]
        }
      }
    });
    expect(neutralFirst.permissionSummary.canUpdateManager).toBe('NEUTRAL');

    const forbiddenFirst = auditCollection({
      collection: {
        manager: USER,
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateManager: [
            { permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER },
            { permanentlyPermittedTimes: FOREVER, permanentlyForbiddenTimes: [] }
          ]
        }
      }
    });
    expect(forbiddenFirst.permissionSummary.canUpdateManager).toBe('FORBIDDEN');
  });

  it('requires full [1, MAX_UINT64] coverage and first-match-wins for canUpdateValidTokenIds', () => {
    const partial = auditCollection({
      collection: {
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateValidTokenIds: [
            { tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER }
          ]
        }
      }
    });
    expect(partial.permissionSummary.canUpdateValidTokenIds).toBe('NEUTRAL');
    expect(partial.findings.some((f) => f.title === tokenIdsTitle)).toBe(true);

    const permittedHoleFirst = auditCollection({
      collection: {
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateValidTokenIds: [
            { tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: FOREVER, permanentlyForbiddenTimes: [] },
            { tokenIds: FOREVER, permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER }
          ]
        }
      }
    });
    expect(permittedHoleFirst.permissionSummary.canUpdateValidTokenIds).toBe('PERMITTED');
    expect(permittedHoleFirst.findings.some((f) => f.title === tokenIdsTitle)).toBe(true);

    const neutralHoleFirst = auditCollection({
      collection: {
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateValidTokenIds: [
            { tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: [] },
            { tokenIds: FOREVER, permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER }
          ]
        }
      }
    });
    expect(neutralHoleFirst.permissionSummary.canUpdateValidTokenIds).toBe('NEUTRAL');
    expect(neutralHoleFirst.findings.some((f) => f.title === tokenIdsTitle)).toBe(true);

    const contiguousSplit = auditCollection({
      collection: {
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateValidTokenIds: [
            { tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER },
            {
              tokenIds: [{ start: '11', end: '18446744073709551615' }],
              permanentlyPermittedTimes: [],
              permanentlyForbiddenTimes: FOREVER
            }
          ]
        }
      }
    });
    expect(contiguousSplit.permissionSummary.canUpdateValidTokenIds).toBe('FORBIDDEN');
    expect(contiguousSplit.findings.some((f) => f.title === tokenIdsTitle)).toBe(false);

    const forbiddenFirstShadowingPermitted = auditCollection({
      collection: {
        collectionApprovals: [],
        collectionPermissions: {
          canUpdateValidTokenIds: [
            { tokenIds: FOREVER, permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER },
            { tokenIds: [{ start: '1', end: '10' }], permanentlyPermittedTimes: FOREVER, permanentlyForbiddenTimes: [] }
          ]
        }
      }
    });
    expect(forbiddenFirstShadowingPermitted.permissionSummary.canUpdateValidTokenIds).toBe('FORBIDDEN');
    expect(forbiddenFirstShadowingPermitted.findings.some((f) => f.title === tokenIdsTitle)).toBe(false);
  });

  it('enforces first-match-wins on blanket approval locks', () => {
    const permittedBeforeBlanket = auditCollection({
      collection: collectionWith([permittedBlanket, blanketLock])
    });
    expect(permittedBeforeBlanket.findings.some((f) => f.title === transferTitle)).toBe(true);

    const neutralBeforeBlanket = auditCollection({
      collection: collectionWith([neutralBlanket, blanketLock])
    });
    expect(neutralBeforeBlanket.findings.some((f) => f.title === transferTitle)).toBe(true);

    const partialForbiddenBeforeBlanket = auditCollection({
      collection: collectionWith([{ ...blanketLock, fromListId: 'Mint' }, blanketLock])
    });
    expect(partialForbiddenBeforeBlanket.findings.some((f) => f.title === transferTitle)).toBe(false);

    const blanketBeforePermitted = auditCollection({
      collection: collectionWith([blanketLock, permittedBlanket])
    });
    expect(blanketBeforePermitted.findings.some((f) => f.title === transferTitle)).toBe(false);
  });

  it.each([
    ['narrow toListId', { toListId: USER }],
    ['narrow initiatedByListId', { initiatedByListId: USER }],
    ['narrow approvalId', { approvalId: 'mint' }],
    ['narrow transferTimes', { transferTimes: [{ start: '1', end: '100' }] }],
    ['narrow tokenIds', { tokenIds: [{ start: '1', end: '1' }] }],
    ['narrow ownershipTimes', { ownershipTimes: [{ start: '1', end: '100' }] }],
    ['missing ownershipTimes', { ownershipTimes: [] }]
  ])('does not treat a partial Mint lock (%s) as locking Mint approvals', (_label, override) => {
    const result = auditCollection({
      collection: {
        collectionApprovals: [mintApproval],
        collectionPermissions: {
          canUpdateCollectionApprovals: [{ ...blanketLock, fromListId: 'Mint', ...override }]
        },
        validTokenIds: FOREVER
      }
    });
    expect(result.findings.some((f) => f.title === mintTitle)).toBe(true);
  });

  it('enforces first-match-wins on scoped Mint locks', () => {
    const fullMintLock = { ...blanketLock, fromListId: 'Mint' };

    // Earlier permitting Mint entry overrides trailing Mint lock
    const mintPermittedFirst = auditCollection({
      collection: {
        collectionApprovals: [mintApproval],
        collectionPermissions: {
          canUpdateCollectionApprovals: [
            { ...fullMintLock, toListId: USER, permanentlyPermittedTimes: FOREVER, permanentlyForbiddenTimes: [] },
            fullMintLock
          ]
        }
      }
    });
    expect(mintPermittedFirst.findings.some((f) => f.title === mintTitle)).toBe(true);

    // Earlier neutral entry overlapping Mint overrides trailing Mint lock
    const neutralFirst = auditCollection({
      collection: {
        collectionApprovals: [mintApproval],
        collectionPermissions: {
          canUpdateCollectionApprovals: [neutralBlanket, fullMintLock]
        }
      }
    });
    expect(neutralFirst.findings.some((f) => f.title === mintTitle)).toBe(true);

    // Earlier post-mint (!Mint) entry is disjoint from Mint, so trailing Mint lock still holds
    const disjointPostMintFirst = auditCollection({
      collection: {
        collectionApprovals: [mintApproval],
        collectionPermissions: {
          canUpdateCollectionApprovals: [
            { ...permittedBlanket, fromListId: '!Mint' },
            fullMintLock
          ]
        }
      }
    });
    expect(disjointPostMintFirst.findings.some((f) => f.title === mintTitle)).toBe(false);
  });

  it('evaluates backingMutable independently of Mint locks (requires both from and to backing address locked)', () => {
    const { generateAliasAddressForIBCBackedDenom } = require('./aliases');
    const backingAddr = generateAliasAddressForIBCBackedDenom(BACKING_DENOM);
    const makeBacked = (canUpdateCollectionApprovals: unknown[]) => ({
      standards: ['Smart Token'],
      validTokenIds: FOREVER,
      invariants: {
        cosmosCoinBackedPath: {
          conversion: { sideA: { denom: BACKING_DENOM } }
        }
      },
      collectionPermissions: { canUpdateCollectionApprovals },
      collectionApprovals: [
        {
          approvalId: 'deposit',
          fromListId: backingAddr,
          toListId: `!${backingAddr}`,
          initiatedByListId: 'All',
          transferTimes: FOREVER,
          tokenIds: FOREVER,
          ownershipTimes: FOREVER,
          approvalCriteria: { allowBackedMinting: true, mustPrioritize: true }
        },
        {
          approvalId: 'withdraw',
          fromListId: `!Mint:${backingAddr}`,
          toListId: backingAddr,
          initiatedByListId: 'All',
          transferTimes: FOREVER,
          tokenIds: FOREVER,
          ownershipTimes: FOREVER,
          approvalCriteria: { allowBackedMinting: true, mustPrioritize: true }
        }
      ]
    });

    // Mint-only lock must NOT silence backing-mutable finding
    const mintOnly = auditCollection({
      collection: makeBacked([{ ...blanketLock, fromListId: 'Mint' }])
    });
    expect(mintOnly.findings.some((f) => f.title === backingTitle)).toBe(true);

    // Only fromListId: backingAddr locked (missing toListId: backingAddr) -> still mutable
    const fromOnly = auditCollection({
      collection: makeBacked([{ ...blanketLock, fromListId: backingAddr }])
    });
    expect(fromOnly.findings.some((f) => f.title === backingTitle)).toBe(true);

    // Only toListId: backingAddr locked (missing fromListId: backingAddr) -> still mutable
    const toOnly = auditCollection({
      collection: makeBacked([{ ...blanketLock, toListId: backingAddr }])
    });
    expect(toOnly.findings.some((f) => f.title === backingTitle)).toBe(true);

    // Both fromListId: backingAddr and toListId: backingAddr locked across full remaining scope -> locked!
    const bothLocked = auditCollection({
      collection: makeBacked([
        { ...blanketLock, fromListId: backingAddr },
        { ...blanketLock, toListId: backingAddr }
      ])
    });
    expect(bothLocked.findings.some((f) => f.title === backingTitle)).toBe(false);

    // Blanket lock covers both directions -> locked!
    const blanket = auditCollection({
      collection: makeBacked([blanketLock])
    });
    expect(blanket.findings.some((f) => f.title === backingTitle)).toBe(false);

    // Earlier permitting entry overlapping backingAddr breaks backing lock under first-match-wins
    const holeBeforeBacking = auditCollection({
      collection: makeBacked([
        { ...permittedBlanket, fromListId: backingAddr, toListId: USER },
        { ...blanketLock, fromListId: backingAddr },
        { ...blanketLock, toListId: backingAddr }
      ])
    });
    expect(holeBeforeBacking.findings.some((f) => f.title === backingTitle)).toBe(true);
  });
});
