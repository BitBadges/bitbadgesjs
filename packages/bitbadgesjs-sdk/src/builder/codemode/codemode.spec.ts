import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  generateCodeModeDts,
  searchCodeModeApi,
  runBitBadgesScript,
  DEFAULT_MAX_SCRIPT_BYTES,
  DEFAULT_MAX_OUTPUT_BYTES
} from './index.js';
import { createServer } from '../server.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

describe('Code Mode — DTS, API Search, Sandboxed VM Execution & MCP Integration (BB-370)', () => {
  describe('generateCodeModeDts & searchCodeModeApi', () => {
    it('generates a complete .d.ts covering all 6 bb.* methods', () => {
      const dts = generateCodeModeDts();
      expect(dts).toContain('declare namespace bb');
      for (const method of [
        'compileSpec',
        'decompileCollection',
        'diffCompileSpec',
        'verifyStandards',
        'analyzeSimulationDiff',
        'findSimilarCollections'
      ]) {
        expect(dts).toContain(method);
      }
      const filtered = generateCodeModeDts('verifyStandards');
      expect(filtered).toContain('verifyStandards');
      expect(filtered).not.toContain('diffCompileSpec');
    });

    it('searches Code Mode symbols and MCP tools deterministically', () => {
      const res = searchCodeModeApi('subscription verify', [
        { name: 'compile_spec', description: 'Compile a BitBadgesSpec v1 subscription' },
        { name: 'unrelated_tool', description: 'Does something else' }
      ]);
      expect(res.codeModeSymbols.some((s) => s.name === 'bb.verifyStandards')).toBe(true);
      expect(res.codeModeSymbols.some((s) => s.name === 'bb.compileSpec')).toBe(true);
      expect(res.mcpTools.map((t) => t.name)).toContain('compile_spec');
      expect(res.mcpTools.map((t) => t.name)).not.toContain('unrelated_tool');
    });
  });

  describe('runBitBadgesScript functional execution', () => {
    it('runs compileSpec -> verifyStandards -> decompileCollection -> diffCompileSpec -> analyzeSimulationDiff -> findSimilarCollections', () => {
      const res = runBitBadgesScript(`
        console.log('starting pipeline');
        const compiled = bb.compileSpec({
          kind: 'subscription',
          creator: '${ALICE_ETH}',
          name: 'CodeMode Sub',
          minting: { durationMs: 2592000000, price: { amount: '5000000', denom: 'uusdc' } },
          transferPolicy: { mode: 'non_transferable' },
          mutability: 'frozen'
        });
        if (!compiled.ok) throw new Error('compile failed');
        const verified = bb.verifyStandards(compiled.compiled.collection);
        const decompiled = bb.decompileCollection(compiled.compiled.collection);
        const simDiff = bb.analyzeSimulationDiff(compiled.compiled.transaction);
        const similar = bb.findSimilarCollections('subscription non_transferable', undefined, { maxTokens: 1000, limit: 2 });
        const diffRes = bb.diffCompileSpec({ ...compiled.compiled.collection, collectionId: '99' }, decompiled.spec);
        return {
          allVerified: verified.allClaimedVerified,
          standards: verified.verifiedStandards,
          kind: decompiled.spec.kind,
          frozenCount: simDiff.permissionsFrozen.length,
          similarCount: similar.matches.length,
          diffOk: diffRes.ok
        };
      `);
      expect(res.ok).toBe(true);
      expect(res.truncated).toBe(false);
      expect(res.logs).toEqual(['starting pipeline']);
      expect(res.result).toEqual({
        allVerified: true,
        standards: ['Subscriptions', 'Non-Transferable'],
        kind: 'subscription',
        frozenCount: expect.any(Number),
        similarCount: expect.any(Number),
        diffOk: true
      });
      expect((res.result as { similarCount: number }).similarCount).toBeGreaterThan(0);
    });
  });

  describe('Adversarial VM Escape & Resource-Exhaustion Hardening', () => {
    it('blocks this.constructor.constructor and globalThis.constructor escapes', () => {
      const r1 = runBitBadgesScript(`this.constructor.constructor('return process')()`);
      expect(r1.ok).toBe(false);
      const r2 = runBitBadgesScript(`globalThis.constructor.constructor('return process')()`);
      expect(r2.ok).toBe(false);
      const r3 = runBitBadgesScript(`return { hasCtor: 'constructor' in globalThis, proto: Object.getPrototypeOf(globalThis) }`);
      expect(r3.ok).toBe(true);
      expect(r3.result).toEqual({ hasCtor: false, proto: null });
    });

    it('blocks classic Node VM host-function escape via bb.compileSpec.constructor.constructor', () => {
      const escapes = [
        `bb.compileSpec.constructor.constructor('return process')()`,
        `bb.compileSpec.constructor('return process')()`,
        `bb.verifyStandards.constructor.constructor('return globalThis.process')()`,
        `console.log.constructor.constructor('return process')()`,
        `(function(){}).constructor('return process')()`,
        `(async function(){}).constructor('return process')()`,
        `(function*(){}).constructor('return process')()`
      ];
      for (const payload of escapes) {
        const res = runBitBadgesScript(payload);
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('ERR_SCRIPT_RUNTIME');
      }
    });

    it('blocks eval, new Function, WebAssembly, and dynamic import (including inside template expressions)', () => {
      expect(runBitBadgesScript(`eval('1 + 1')`).ok).toBe(false);
      expect(runBitBadgesScript(`new Function('return 42')()`).ok).toBe(false);
      expect(runBitBadgesScript(`new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]))`).ok).toBe(false);
      const dynImport = runBitBadgesScript(`import('node:fs')`);
      expect(dynImport.ok).toBe(false);
      expect(dynImport.error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      const tplImport = runBitBadgesScript('`${import("node:fs")}`');
      expect(tplImport.ok).toBe(false);
      expect(tplImport.error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      // Regex literal trick attempting to hide dynamic import behind a quote inside /'/
      const regexTrick = runBitBadgesScript(`const r = /'/; import('node:fs');`);
      expect(regexTrick.ok).toBe(false);
      expect(regexTrick.error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      // Legitimate string mentioning import() must still work
      const safeStr = runBitBadgesScript(`return "use import('foo') in docs";`);
      expect(safeStr.ok).toBe(true);
    });

    it('ensures process, require, fetch, global, Buffer, fs, child_process are completely absent', () => {
      const res = runBitBadgesScript(`
        return {
          process: typeof process,
          require: typeof require,
          fetch: typeof fetch,
          global: typeof global,
          Buffer: typeof Buffer,
          fs: typeof fs,
          child_process: typeof child_process,
          setTimeout: typeof setTimeout,
          WebAssembly: typeof WebAssembly
        };
      `);
      expect(res.ok).toBe(true);
      expect(res.result).toEqual({
        process: 'undefined',
        require: 'undefined',
        fetch: 'undefined',
        global: 'undefined',
        Buffer: 'undefined',
        fs: 'undefined',
        child_process: 'undefined',
        setTimeout: 'undefined',
        WebAssembly: 'undefined'
      });
    });

    it('blocks Error.prepareStackTrace hijacking and prototype/namespace tampering', () => {
      const r1 = runBitBadgesScript(`
        Error.prepareStackTrace = function(err, stack) { return stack.map(s => s.getFunction()); };
        try { bb.compileSpec(null); } catch (e) { return e.stack; }
      `);
      expect(r1.ok).toBe(false);

      const r2 = runBitBadgesScript(`Object.prototype.pwned = true; return ({}).pwned;`);
      expect(r2.ok).toBe(false);

      const r3 = runBitBadgesScript(`bb.compileSpec = () => 'hacked'; return bb.compileSpec();`);
      expect(r3.ok).toBe(false);
    });

    it('enforces execution timeout on infinite loops and malicious toJSON() traps', () => {
      const loopRes = runBitBadgesScript(`while (true) {}`, { timeoutMs: 80 });
      expect(loopRes.ok).toBe(false);
      expect(loopRes.error?.code).toBe('ERR_SCRIPT_TIMEOUT');

      const toJsonBomb = runBitBadgesScript(`return { toJSON() { while (true) {} } };`, { timeoutMs: 120 });
      expect(toJsonBomb.ok).toBe(false);
      expect(toJsonBomb.error?.code).toBe('ERR_SCRIPT_TIMEOUT');
    });

    it('enforces 32 KiB input script cap and 64 KiB output JSON truncation', () => {
      const hugeScript = `'a';`.repeat(Math.ceil(DEFAULT_MAX_SCRIPT_BYTES / 3) + 10);
      const tooBig = runBitBadgesScript(hugeScript);
      expect(tooBig.ok).toBe(false);
      expect(tooBig.error?.code).toBe('ERR_SCRIPT_TOO_LARGE');

      const massiveOut = runBitBadgesScript(`return 'x'.repeat(120000);`);
      expect(massiveOut.ok).toBe(true);
      expect(massiveOut.truncated).toBe(true);
      expect(massiveOut.result).toBeNull();
      expect(massiveOut.outputBytes).toBeGreaterThan(DEFAULT_MAX_OUTPUT_BYTES);
      expect(Buffer.byteLength(massiveOut.outputPreview ?? '', 'utf8')).toBeLessThanOrEqual(DEFAULT_MAX_OUTPUT_BYTES);
      expect(massiveOut.outputPreview?.endsWith('...[truncated]')).toBe(true);
    });

    it('rejects async/Promise return values cleanly', () => {
      const asyncRes = runBitBadgesScript(`return Promise.resolve(123);`);
      expect(asyncRes.ok).toBe(false);
      expect(asyncRes.error?.code).toBe('ERR_ASYNC_NOT_SUPPORTED');
    });
  });

  describe('MCP server registration in both Local and Remote modes', () => {
    for (const mode of ['local', 'remote'] as const) {
      it(`exposes search_api, describe_sdk, run_bitbadges_script, and find_similar_collections in ${mode} mode`, async () => {
        const server = createServer({ mode });
        const client = new Client({ name: `codemode-test-${mode}`, version: '1.0.0' });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        try {
          const listed = await client.listTools();
          const names = listed.tools.map((t) => t.name);
          expect(names).toContain('search_api');
          expect(names).toContain('describe_sdk');
          expect(names).toContain('run_bitbadges_script');
          expect(names).toContain('find_similar_collections');
          if (mode === 'remote') {
            expect(names).not.toContain('run_lifecycle');
          }

          const dtsRes = await client.callTool({ name: 'describe_sdk', arguments: {} });
          expect(dtsRes.isError).toBeFalsy();
          expect((dtsRes.content as Array<{ text: string }>)[0].text).toContain('declare namespace bb');

          const searchRes = await client.callTool({ name: 'search_api', arguments: { query: 'verifyStandards' } });
          expect(searchRes.isError).toBeFalsy();
          expect((searchRes.structuredContent as any).codeModeSymbols[0].name).toBe('bb.verifyStandards');

          const runRes = await client.callTool({
            name: 'run_bitbadges_script',
            arguments: { code: `return bb.findSimilarCollections('subscription').matches.length;` }
          });
          expect(runRes.isError).toBeFalsy();
          expect((runRes.structuredContent as any).result).toBeGreaterThan(0);

          const simRes = await client.callTool({
            name: 'find_similar_collections',
            arguments: { query: 'agent_wallet', limit: 2, maxTokens: 1000 }
          });
          expect(simRes.isError).toBeFalsy();
          expect((simRes.structuredContent as any).matches.length).toBeGreaterThan(0);
        } finally {
          await client.close();
          await server.close();
        }
      });
    }
  });
});
