import path from 'node:path';

/**
 * Parallel dual-target (CJS + ESM) TypeScript build and path-alias rewrite.
 *
 * Uses `tsc -p` (no `.tsbuildinfo` emitted into `dist/`) and runs the CJS and ESM
 * compilations concurrently, followed by concurrent `tsc-alias` rewrites.
 */
const tscBin = path.resolve('node_modules/.bin/tsc');
const tscAliasBin = path.resolve('node_modules/.bin/tsc-alias');

async function runParallel(commands: readonly (readonly string[])[]): Promise<void> {
  const procs = commands.map((cmd) =>
    Bun.spawn([...cmd], {
      stdout: 'inherit',
      stderr: 'inherit'
    })
  );
  const codes = await Promise.all(procs.map((p) => p.exited));
  for (let i = 0; i < codes.length; i++) {
    if (codes[i] !== 0) {
      process.exit(codes[i] ?? 1);
    }
  }
}

await runParallel([
  [tscBin, '-p', 'tsconfig.build.json'],
  [tscBin, '-p', 'tsconfig-esm.build.json']
]);

await runParallel([
  [tscAliasBin, '-p', 'tsconfig.build.json'],
  [tscAliasBin, '-p', 'tsconfig-esm.build.json']
]);
