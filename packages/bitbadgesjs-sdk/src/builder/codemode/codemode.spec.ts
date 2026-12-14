import ts from 'typescript';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  generateCodeModeDts,
  searchCodeModeApi,
  runBitBadgesScript,
  isExperimentalCodeModeEnabled,
  DEFAULT_MAX_SCRIPT_BYTES,
  DEFAULT_MAX_OUTPUT_BYTES
} from './index.js';
import { createServer } from '../server.js';
import { isToolRemoteSafe } from '../tools/registry.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

describe('Experimental Local-Only Code Mode — DTS, API Search, Sandboxed VM Execution & MCP Integration (BB-370)', () => {
  const savedFlag = process.env.BITBADGES_EXPERIMENTAL_CODEMODE;

  beforeEach(() => {
    delete process.env.BITBADGES_EXPERIMENTAL_CODEMODE;
  });

  afterAll(() => {
    if (savedFlag === undefined) delete process.env.BITBADGES_EXPERIMENTAL_CODEMODE;
    else process.env.BITBADGES_EXPERIMENTAL_CODEMODE = savedFlag;
  });

  describe('feature flag gating', () => {
    it('is disabled by default and returns ERR_EXPERIMENTAL_CODEMODE_DISABLED until opted in', () => {
      expect(isExperimentalCodeModeEnabled()).toBe(false);
      const disabled = runBitBadgesScript(`return 1 + 1;`);
      expect(disabled.ok).toBe(false);
      expect(disabled.error?.code).toBe('ERR_EXPERIMENTAL_CODEMODE_DISABLED');

      const optedIn = runBitBadgesScript(`return 1 + 1;`, { experimentalCodeMode: true });
      expect(optedIn.ok).toBe(true);
      expect(optedIn.result).toBe(2);

      process.env.BITBADGES_EXPERIMENTAL_CODEMODE = '1';
      expect(isExperimentalCodeModeEnabled()).toBe(true);
      const viaEnv = runBitBadgesScript(`return 2 + 2;`);
      expect(viaEnv.ok).toBe(true);
      expect(viaEnv.result).toBe(4);
    });
  });

  describe('generateCodeModeDts & searchCodeModeApi', () => {
    it('generates valid standalone .d.ts covering only the 4 real canonical bb.* helpers (plus console, unmapped, CompileSpecOptions, Solana note)', () => {
      const fullDts = generateCodeModeDts();
      expect(fullDts).toContain('declare namespace bb');
      expect(fullDts).toContain('declare const console');
      expect(fullDts).toContain('unmapped?: Record<string, unknown>');
      expect(fullDts).toContain('interface CompileSpecOptions');
      expect(fullDts).toContain('experimental');
      for (const method of ['compileSpec', 'decompileCollection', 'diffCompileSpec', 'analyzeSimulationDiff']) {
        expect(fullDts).toContain(method);
      }
      // Removed fake helpers MUST NOT exist
      expect(fullDts).not.toContain('findSimilarCollections');
      expect(fullDts).not.toContain('verifyStandards(');

      // Filtered output must include all referenced interfaces so it parses cleanly as standalone TS
      const filtered = generateCodeModeDts('diffCompileSpec');
      expect(filtered).toContain('diffCompileSpec');
      expect(filtered).not.toContain('analyzeSimulationDiff');
      expect(filtered).toContain('interface BitBadgesSpec');
      expect(filtered).toContain('interface CompileSpecOptions');
      expect(filtered).toContain('interface CompiledDiff');
      expect(filtered).toContain('interface SpecDiagnostic');

      // Verify both full and filtered .d.ts parse with zero TypeScript syntax errors
      for (const src of [fullDts, filtered]) {
        const sf = ts.createSourceFile('codemode.d.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        expect((sf as any).parseDiagnostics ?? []).toEqual([]);
      }
    });

    it('searches Code Mode symbols and MCP tools deterministically', () => {
      const res = searchCodeModeApi('subscription compile', [
        { name: 'compile_spec', description: 'Compile a BitBadgesSpec v1 subscription' },
        { name: 'unrelated_tool', description: 'Does something else' }
      ]);
      expect(res.codeModeSymbols.some((s) => s.name === 'bb.compileSpec')).toBe(true);
      expect(res.mcpTools.map((t) => t.name)).toContain('compile_spec');
      expect(res.mcpTools.map((t) => t.name)).not.toContain('unrelated_tool');
    });
  });

  describe('runBitBadgesScript functional execution', () => {
    it('runs compileSpec -> decompileCollection -> diffCompileSpec -> analyzeSimulationDiff and omits fake helpers', () => {
      const res = runBitBadgesScript(
        `
        console.log('starting pipeline');
        const compiled = bb.compileSpec({
          kind: 'subscription',
          creator: '${ALICE_ETH}',
          name: 'CodeMode Sub',
          minting: { durationMs: 2592000000, price: { amount: '5000000000000000', denom: 'abadge' } },
          transferPolicy: { mode: 'non_transferable' },
          mutability: 'frozen'
        });
        if (!compiled.ok) throw new Error('compile failed');
        const decompiled = bb.decompileCollection(compiled.compiled.collection);
        const simDiff = bb.analyzeSimulationDiff(compiled.compiled.transaction);
        const diffRes = bb.diffCompileSpec({ ...compiled.compiled.collection, collectionId: '99' }, decompiled.spec);
        return {
          allVerified: simDiff.verifiedStandards.allClaimedVerified,
          kind: decompiled.spec.kind,
          frozenCount: simDiff.permissionsFrozen.length,
          diffOk: diffRes.ok,
          hasFindSimilar: 'findSimilarCollections' in bb,
          hasVerifyStandards: 'verifyStandards' in bb
        };
      `,
        { experimentalCodeMode: true }
      );
      expect(res.ok).toBe(true);
      expect(res.truncated).toBe(false);
      expect(res.logs).toEqual(['starting pipeline']);
      expect(res.result).toEqual({
        allVerified: true,
        kind: 'subscription',
        frozenCount: expect.any(Number),
        diffOk: true,
        hasFindSimilar: false,
        hasVerifyStandards: false
      });
    });
  });

  describe('Adversarial VM Escape & Resource-Exhaustion Hardening', () => {
    const opts = { experimentalCodeMode: true } as const;

    it('blocks this.constructor.constructor and globalThis.constructor escapes', () => {
      expect(runBitBadgesScript(`this.constructor.constructor('return process')()`, opts).ok).toBe(false);
      expect(runBitBadgesScript(`globalThis.constructor.constructor('return process')()`, opts).ok).toBe(false);
      const r3 = runBitBadgesScript(
        `return { hasCtor: 'constructor' in globalThis, proto: Object.getPrototypeOf(globalThis) }`,
        opts
      );
      expect(r3.ok).toBe(true);
      expect(r3.result).toEqual({ hasCtor: false, proto: null });
    });

    it('blocks host-function constructor escapes', () => {
      const escapes = [
        `bb.compileSpec.constructor.constructor('return process')()`,
        `bb.compileSpec.constructor('return process')()`,
        `bb.analyzeSimulationDiff.constructor.constructor('return globalThis.process')()`,
        `console.log.constructor.constructor('return process')()`,
        `(function(){}).constructor('return process')()`
      ];
      for (const payload of escapes) {
        const res = runBitBadgesScript(payload, opts);
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('ERR_SCRIPT_RUNTIME');
      }
    });

    it('blocks eval, new Function, WebAssembly, and dynamic import', () => {
      expect(runBitBadgesScript(`eval('1 + 1')`, opts).ok).toBe(false);
      expect(runBitBadgesScript(`new Function('return 42')()`, opts).ok).toBe(false);
      expect(runBitBadgesScript(`new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]))`, opts).ok).toBe(false);
      expect(runBitBadgesScript(`import('node:fs')`, opts).error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      expect(runBitBadgesScript('`${import("node:fs")}`', opts).error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      expect(runBitBadgesScript(`const r = /'/; import('node:fs');`, opts).error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      // Template-literal `${"}"}` bypass MUST be blocked, while `"import('x')"` inside `${...}` is safe
      expect(runBitBadgesScript('`${"}"}`; import("node:fs")', opts).error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      expect(runBitBadgesScript('return `${"import(\'x\')"}`;', opts).ok).toBe(true);
      expect(runBitBadgesScript(`return "use import('foo') in docs";`, opts).ok).toBe(true);
    });

    it('blocks SDK-C1 lexer bypass PoCs (postfix ++/--, division, parens, braces, comments, templates, import.meta, export, async)', () => {
      // Exact SDK-C1 PoC and division/regex disambiguation variants
      const forbiddenImportPayloads = [
        `let x = 1; x++ / 1; import('node:fs'); // /`,
        `let x = 1; x-- / 1; import('node:fs'); // /`,
        `let a = 4, b = 2; a / b; import('node:fs'); // /`,
        `(1) / 2; import('node:fs'); // /`,
        `const o = {} / 1; import('node:fs'); // /`,
        `const f = function() {} / 1; import('node:fs'); // /`,
        `if (true) /'/; import('node:fs');`,
        `if (true) {} /'/; import('node:fs');`,
        `// line comment\rimport('node:fs');`,
        `// line comment\u2028import('node:fs');`,
        `// line comment\u2029import('node:fs');`,
        `<!-- html comment\nimport('node:fs');`,
        `/* block comment */ import /* inner */ ('node:fs');`,
        '`${`${"}"}`}`; import("node:fs");',
        `import.meta.url`,
        `import fs from 'node:fs';`,
        `export const leaked = 1;`,
        `export default 42;`
      ];
      for (const payload of forbiddenImportPayloads) {
        const res = runBitBadgesScript(payload, opts);
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('ERR_FORBIDDEN_SYNTAX');
      }

      // Async syntax variants must be rejected synchronously
      const forbiddenAsyncPayloads = [
        `async () => {}`,
        `return async () => 1;`,
        `async function run() { return 1; }`,
        `const fn = async x => x + 1;`,
        `const obj = { async m() { return 1; } };`,
        `await 1;`
      ];
      for (const payload of forbiddenAsyncPayloads) {
        const res = runBitBadgesScript(payload, opts);
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('ERR_ASYNC_NOT_SUPPORTED');
      }

      // Runtime-isolated globals and dynamic codegen remain blocked
      expect(runBitBadgesScript(`return process.env;`, opts).ok).toBe(false);
      expect(runBitBadgesScript(`return new Function('return 1')();`, opts).ok).toBe(false);
      expect(runBitBadgesScript(`return globalThis.process.env;`, opts).ok).toBe(false);

      // Legitimate postfix ++/-- division and strings containing forbidden words still work
      const safe = runBitBadgesScript(
        `let x = 10; const y = x++ / 2; const z = x-- / 2; return { x, y, z, s: "import('x')", t: \`\${"export default 1"}\` };`,
        opts
      );
      expect(safe.ok).toBe(true);
      expect(safe.result).toEqual({ x: 10, y: 5, z: 5.5, s: "import('x')", t: 'export default 1' });
    });

    it('prevents guest Promise.reject from triggering host unhandledRejection events', async () => {
      const unhandled: unknown[] = [];
      const listener = (reason: unknown) => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', listener);
      try {
        const r1 = runBitBadgesScript(`Promise.reject(new Error('guest-boom')); return 1;`, opts);
        const r2 = runBitBadgesScript(`new Promise((_, rej) => rej(new Error('guest-boom-2'))); return 2;`, opts);
        expect(r1.ok).toBe(true);
        expect(r2.ok).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', listener);
      }
    });

    it('blocks host-realm RangeError stack-exhaustion escapes and getter DoS bombs on thrown values', () => {
      // Stack-exhaustion attempt trying to catch a host-realm RangeError from rawDispatch entry
      const stackEscape = runBitBadgesScript(
        `
        let escaped = false;
        function dive(n) {
          try {
            if (n > 0) dive(n - 1);
            bb.compileSpec({});
          } catch (e) {
            try {
              const p = e.constructor.constructor('return process')();
              if (p) escaped = true;
            } catch (_) {}
          }
        }
        dive(20000);
        return { escaped };
      `,
        opts
      );
      if (stackEscape.ok) {
        expect((stackEscape.result as { escaped: boolean }).escaped).toBe(false);
      } else {
        expect(stackEscape.error?.code).toBe('ERR_SCRIPT_RUNTIME');
      }

      // Malicious VM-thrown object with infinite-loop getters on `code` and `message`
      const start = Date.now();
      const getterBomb = runBitBadgesScript(
        `throw { get code() { while (true) {} }, get message() { while (true) {} } };`,
        { ...opts, timeoutMs: 150 }
      );
      expect(Date.now() - start).toBeLessThan(1500);
      expect(getterBomb.ok).toBe(false);
      expect(getterBomb.error?.code).toBe('ERR_SCRIPT_RUNTIME');
    });

    it('enforces host experimentalSolana policy so scripts cannot bypass it via options arg', () => {
      const savedSolana = process.env.BITBADGES_EXPERIMENTAL_SOLANA;
      delete process.env.BITBADGES_EXPERIMENTAL_SOLANA;
      try {
        const bypassAttempt = runBitBadgesScript(
          `
          const c = bb.compileSpec(
            { ledger: 'solana', kind: 'fungible', creator: '11111111111111111111111111111111', name: 'Sol' },
            { experimentalSolana: true }
          );
          const d = bb.diffCompileSpec(
            { collectionId: '1' },
            { ledger: 'solana', kind: 'fungible', creator: '11111111111111111111111111111111', name: 'Sol' },
            { experimentalSolana: true }
          );
          let simErr = null;
          try {
            bb.analyzeSimulationDiff({ ledger: 'solana', collection: {} });
          } catch (e) {
            simErr = e.message;
          }
          return {
            compileCode: c.ok ? null : c.diagnostics[0].code,
            diffCode: d.ok ? null : d.diagnostics[0].code,
            simErr
          };
        `,
          opts
        );
        expect(bypassAttempt.ok).toBe(true);
        expect(bypassAttempt.result).toEqual({
          compileCode: 'ERR_EXPERIMENTAL_SOLANA_DISABLED',
          diffCode: 'ERR_EXPERIMENTAL_SOLANA_DISABLED',
          simErr: expect.stringContaining('ERR_EXPERIMENTAL_SOLANA_DISABLED')
        });

        // Host opt-in enables Solana inside the script
        const hostAllowed = runBitBadgesScript(
          `return bb.compileSpec({ ledger: 'solana', kind: 'fungible', creator: '11111111111111111111111111111111', name: 'Sol' }).ok;`,
          { experimentalCodeMode: true, experimentalSolana: true }
        );
        expect(hostAllowed.ok).toBe(true);
        expect(hostAllowed.result).toBe(true);
      } finally {
        if (savedSolana === undefined) delete process.env.BITBADGES_EXPERIMENTAL_SOLANA;
        else process.env.BITBADGES_EXPERIMENTAL_SOLANA = savedSolana;
      }
    });

    it('enforces execution timeout, 32 KiB script cap, 64 KiB output truncation, and rejects Promises', () => {
      expect(runBitBadgesScript(`while (true) {}`, { ...opts, timeoutMs: 80 }).error?.code).toBe('ERR_SCRIPT_TIMEOUT');
      expect(runBitBadgesScript(`return { toJSON() { while (true) {} } };`, { ...opts, timeoutMs: 120 }).error?.code).toBe(
        'ERR_SCRIPT_TIMEOUT'
      );

      const hugeScript = `'a';`.repeat(Math.ceil(DEFAULT_MAX_SCRIPT_BYTES / 3) + 10);
      expect(runBitBadgesScript(hugeScript, opts).error?.code).toBe('ERR_SCRIPT_TOO_LARGE');

      const massiveOut = runBitBadgesScript(`return 'x'.repeat(120000);`, opts);
      expect(massiveOut.ok).toBe(true);
      expect(massiveOut.truncated).toBe(true);
      expect(massiveOut.outputBytes).toBeGreaterThan(DEFAULT_MAX_OUTPUT_BYTES);

      expect(runBitBadgesScript(`return Promise.resolve(123);`, opts).error?.code).toBe('ERR_ASYNC_NOT_SUPPORTED');
    });
  });

  describe('MCP server registration — strictly LOCAL-ONLY for run_bitbadges_script', () => {
    it('marks run_bitbadges_script as remoteSafe=false and excludes it from remote mode', async () => {
      expect(isToolRemoteSafe('run_bitbadges_script')).toBe(false);
      expect(isToolRemoteSafe('describe_sdk')).toBe(true);
      expect(isToolRemoteSafe('search_api')).toBe(true);

      const remoteServer = createServer({ mode: 'remote' });
      const remoteClient = new Client({ name: 'codemode-remote-test', version: '1.0.0' });
      const [rcTransport, rsTransport] = InMemoryTransport.createLinkedPair();
      await remoteServer.connect(rsTransport);
      await remoteClient.connect(rcTransport);
      try {
        const listed = await remoteClient.listTools();
        const names = listed.tools.map((t) => t.name);
        expect(names).not.toContain('run_bitbadges_script');
        expect(names).toContain('describe_sdk');
        expect(names).toContain('search_api');

        const blocked = await remoteClient.callTool({
          name: 'run_bitbadges_script',
          arguments: { code: 'return 1;' }
        });
        expect(blocked.isError).toBe(true);
        expect((blocked.structuredContent as any)?.error?.code).toBe('ERR_LOCAL_ONLY_TOOL');
      } finally {
        await remoteClient.close();
        await remoteServer.close();
      }
    });

    it('gates run_bitbadges_script in local mode behind BITBADGES_EXPERIMENTAL_CODEMODE=1', async () => {
      const localServer = createServer({ mode: 'local' });
      const localClient = new Client({ name: 'codemode-local-test', version: '1.0.0' });
      const [lcTransport, lsTransport] = InMemoryTransport.createLinkedPair();
      await localServer.connect(lsTransport);
      await localClient.connect(lcTransport);
      try {
        const listed = await localClient.listTools();
        expect(listed.tools.map((t) => t.name)).toContain('run_bitbadges_script');

        // Disabled by default
        const offRes = await localClient.callTool({
          name: 'run_bitbadges_script',
          arguments: { code: 'return 42;' }
        });
        expect(offRes.isError).toBe(true);
        expect((offRes.structuredContent as any)?.error?.code).toBe('ERR_EXPERIMENTAL_CODEMODE_DISABLED');

        // Enabled via env flag
        process.env.BITBADGES_EXPERIMENTAL_CODEMODE = '1';
        const onRes = await localClient.callTool({
          name: 'run_bitbadges_script',
          arguments: { code: 'return 42;' }
        });
        expect(onRes.isError).toBeFalsy();
        expect((onRes.structuredContent as any)?.result).toBe(42);
      } finally {
        await localClient.close();
        await localServer.close();
      }
    });
  });
});
