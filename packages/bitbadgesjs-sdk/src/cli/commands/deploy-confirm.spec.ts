import { queryTxViaBinary } from './deploy.js';

function fakeSpawn(status: number, stdout: string, seen: { bin?: string; args?: string[] } = {}): any {
  return (bin: string, args: string[]) => {
    seen.bin = bin;
    seen.args = args;
    return { status, stdout };
  };
}

describe('queryTxViaBinary (keyring --exec fallback when the LCD is off)', () => {
  const broadcastArgs = ['tx', 'tokenization', 'create-collection', 'f.json', '--from', 'alice', '--node', 'http://localhost:26657', '--home', '/tmp/h', '--chain-id', 'c'];

  it('reuses --node and --home and maps code/height/raw_log/events', () => {
    const seen: { bin?: string; args?: string[] } = {};
    const r = queryTxViaBinary('bitbadgeschaind', 'ABC', broadcastArgs, fakeSpawn(0, JSON.stringify({ txhash: 'ABC', code: 0, height: '87', raw_log: '', events: [{ type: 'x' }] }), seen));
    expect(seen.args).toEqual(['query', 'tx', 'ABC', '--output', 'json', '--node', 'http://localhost:26657', '--home', '/tmp/h']);
    expect(r).toEqual({ code: 0, height: 87, rawLog: '', events: [{ type: 'x' }] });
  });

  it('reports a failed DeliverTx code', () => {
    const r = queryTxViaBinary('b', 'ABC', broadcastArgs, fakeSpawn(0, JSON.stringify({ txhash: 'ABC', code: 4, height: '9', raw_log: 'collection does not exist' })));
    expect(r?.code).toBe(4);
    expect(r?.rawLog).toMatch(/does not exist/);
  });

  it('returns undefined when the binary fails or prints non-JSON', () => {
    expect(queryTxViaBinary('b', 'ABC', broadcastArgs, fakeSpawn(1, ''))).toBeUndefined();
    expect(queryTxViaBinary('b', 'ABC', broadcastArgs, fakeSpawn(0, 'not json'))).toBeUndefined();
  });

  it('omits --node / --home when the broadcast had none', () => {
    const seen: { bin?: string; args?: string[] } = {};
    queryTxViaBinary('b', 'ABC', ['tx', 'bank', 'send'], fakeSpawn(1, '', seen));
    expect(seen.args).toEqual(['query', 'tx', 'ABC', '--output', 'json']);
  });
});
