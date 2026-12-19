import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

describe('scripts/gen-skill-docs.ts', () => {
  const sdkRoot = resolve(__dirname, '..');
  const scriptPath = resolve(__dirname, 'gen-skill-docs.ts');

  function runScript(args: string[], envOverrides: Record<string, string | undefined>) {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
    return spawnSync('bun', [scriptPath, ...args], {
      cwd: sdkRoot,
      env,
      encoding: 'utf-8',
      timeout: 30_000
    });
  }

  it('--check fails with ENOENT and never creates directories when DOCS_OUTPUT_DIR does not exist', () => {
    const base = mkdtempSync(join(tmpdir(), 'gen-skill-docs-check-'));
    try {
      const parent = join(base, 'nested');
      const target = join(parent, 'skills');

      const res = runScript(['--check'], {
        DOCS_OUTPUT_DIR: target,
        DOCS_DIR: undefined
      });

      expect(res.status).not.toBe(0);
      expect(res.stderr + res.stdout).toMatch(/ENOENT|no such file/i);
      expect(existsSync(target)).toBe(false);
      expect(existsSync(parent)).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('--check fails without creating agents/skills when DOCS_DIR lacks the skills directory', () => {
    const fakeDocs = mkdtempSync(join(tmpdir(), 'gen-skill-docs-repo-'));
    try {
      const res = runScript(['--check'], {
        DOCS_OUTPUT_DIR: undefined,
        DOCS_DIR: fakeDocs
      });

      expect(res.status).not.toBe(0);
      expect(res.stderr + res.stdout).toMatch(/ENOENT|no such file/i);
      expect(existsSync(join(fakeDocs, 'agents'))).toBe(false);
      expect(existsSync(join(fakeDocs, 'x-tokenization'))).toBe(false);
    } finally {
      rmSync(fakeDocs, { recursive: true, force: true });
    }
  });

  it('generates skill docs, verifies cleanly with --check, and detects drift read-only', () => {
    const base = mkdtempSync(join(tmpdir(), 'gen-skill-docs-e2e-'));
    try {
      const target = join(base, 'agents', 'skills');

      const gen = runScript([], {
        DOCS_OUTPUT_DIR: target,
        DOCS_DIR: undefined
      });
      expect(gen.status).toBe(0);
      expect(existsSync(join(target, 'README.md'))).toBe(true);

      const checkPass = runScript(['--check'], {
        DOCS_OUTPUT_DIR: target,
        DOCS_DIR: undefined
      });
      expect(checkPass.status).toBe(0);
      expect(checkPass.stdout).toContain('Verified');

      const readmePath = join(target, 'README.md');
      const driftedContent = '# drifted\n';
      writeFileSync(readmePath, driftedContent, 'utf-8');

      const checkDrift = runScript(['--check'], {
        DOCS_OUTPUT_DIR: target,
        DOCS_DIR: undefined
      });
      expect(checkDrift.status).not.toBe(0);
      expect(checkDrift.stderr + checkDrift.stdout).toContain('Generated skill documentation drift');
      expect(readFileSync(readmePath, 'utf-8')).toBe(driftedContent);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
