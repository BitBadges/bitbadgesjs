import {
  createStandardActionTools,
  getStandardActionSurfaceForTool,
  isStandardActionSurfaceLoaded,
  preloadStandardActionSurfaces
} from './standardActions.js';

test('preloadStandardActionSurfaces populates commandCache via static-literal async loaders', async () => {
  expect(getStandardActionSurfaceForTool('standard_vault_deposit')).toBe('vault');
  expect(getStandardActionSurfaceForTool('not_a_standard_tool')).toBeUndefined();

  await preloadStandardActionSurfaces(['vault']);
  expect(isStandardActionSurfaceLoaded('vault')).toBe(true);

  const tools = createStandardActionTools(jest.fn(), () => 'catalog');
  expect(tools.standard_vault_deposit.tool.name).toBe('standard_vault_deposit');
  expect(tools.standard_vault_deposit.tool.inputSchema.properties).toHaveProperty('amount');

  await preloadStandardActionSurfaces();
  expect(isStandardActionSurfaceLoaded('prediction-markets')).toBe(true);
  expect(isStandardActionSurfaceLoaded('issuer-controlled')).toBe(true);
});

test('standard actions expose business inputs but no signing, shell, credential or file controls', async () => {
  const execute = jest.fn();
  const tools = createStandardActionTools(execute, () => 'catalog');
  expect(Object.keys(tools).length).toBeGreaterThan(40);
  const pay = tools.standard_pay_requests_pay;
  expect(pay.tool.inputSchema.required).toEqual(expect.arrayContaining(['creator', 'collectionId']));
  expect(pay.tool.inputSchema.properties).toHaveProperty('obligation');
  for (const key of ['browser', 'burner', 'exec', 'shell', 'apiKey', 'outputFile', 'url']) {
    await expect(pay.run({ collectionId: '1', creator: 'payer', [key]: true })).rejects.toThrow();
  }
  expect(execute).not.toHaveBeenCalled();
});

test('executes the documented CLI action with literal values and checks the installed catalog', async () => {
  const execute = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, data: { catalogHash: 'catalog' } })
    .mockResolvedValueOnce({ ok: true, data: { typeUrl: '/tokenization.MsgTransferTokens', value: {} }, warnings: [] });
  const tools = createStandardActionTools(execute, () => 'catalog');
  await expect(
    tools.standard_pay_requests_pay.run({ collectionId: '--browser', creator: 'payer', obligation: '$(example)', units: '1', mainnet: true })
  ).resolves.toMatchObject({ ok: true });
  expect(execute.mock.calls[0][0]).toEqual(['dev', 'capabilities']);
  const argv = execute.mock.calls[1][0];
  expect(argv.slice(0, 2)).toEqual(['pay-requests', 'pay']);
  expect(argv).toContain('--obligation=$(example)');
  expect(argv.slice(-2)).toEqual(['--', '--browser']);
  expect(argv).toContain('--mainnet');
});

test('rejects mismatched CLI versions before querying payment state and preserves action failures', async () => {
  const execute = jest.fn().mockResolvedValue({ ok: true, data: { catalogHash: 'older' } });
  const tools = createStandardActionTools(execute, () => 'current');
  await expect(tools.standard_subscriptions_claim.run({ collectionId: '1', creator: 'payer' })).rejects.toThrow(/same.*installation|catalog/i);
  expect(execute).toHaveBeenCalledTimes(1);
  execute
    .mockReset()
    .mockResolvedValueOnce({ ok: true, data: { catalogHash: 'current' } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'not_found', message: 'Collection missing' } });
  await expect(tools.standard_subscriptions_claim.run({ collectionId: '1', creator: 'payer' })).resolves.toMatchObject({ ok: false });
});

test('rejects incompatible networks and missing business fields before invoking the CLI', async () => {
  const execute = jest.fn();
  const tools = createStandardActionTools(execute, () => 'catalog');
  await expect(tools.standard_subscriptions_status.run({ collectionId: '1' })).rejects.toThrow();
  await expect(tools.standard_pay_requests_pay.run({ collectionId: '1', creator: 'payer', mainnet: true, testnet: true })).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
});

test('spendable purchase tools expose explicit tier selection', () => {
  const tools = createStandardActionTools(jest.fn(), () => 'catalog');
  expect(tools.standard_spendable_credits_purchase.tool.inputSchema.properties).toHaveProperty('approvalId');
});

test('spendable quote exposes unsigned exact tier selection through MCP', async () => {
  const execute = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, data: { catalogHash: 'catalog' } })
    .mockResolvedValueOnce({ ok: true, data: { paymentAmount: '20', creditsAmount: '6' } });
  const tools = createStandardActionTools(execute, () => 'catalog');
  expect(tools.standard_spendable_credits_quote.tool.inputSchema.required).toContain('units');
  await tools.standard_spendable_credits_quote.run({ collectionId: '3', units: '2', approvalId: 'spendable-purchase-2' });
  expect(execute.mock.calls[1][0]).toContain('--approval-id=spendable-purchase-2');
  expect(execute.mock.calls[1][0].slice(0, 2)).toEqual(['spendable-credits', 'quote']);
});
