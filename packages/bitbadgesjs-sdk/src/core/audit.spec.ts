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
