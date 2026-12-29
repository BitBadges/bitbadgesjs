/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  testEnvironment: 'node',
  // Allow headroom for cold-cache on-demand ts-jest + typia compilation when a
  // worker's first test lazily imports `apiPayloadValidators.ts` or
  // `modelPayloadValidators.ts`.
  testTimeout: 30000,
  setupFiles: ['./jest.setup.js'],
  roots: ['<rootDir>/src', '<rootDir>/scripts'],
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/scripts/**/*.spec.ts'],
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',

    '^(..?/.+)\\.js$': '$1',
    '^(..?/.+)\\.ts$': '$1'
  },
  resolver: 'ts-jest-resolver',
  transformIgnorePatterns: ['/node_modules/(?!(ai|@ai-sdk|@workflow/serde|eventsource-parser|fast-check|zod/v4/(?:locales|core))/)'],
  transform: {
    // Only the consolidated validator modules that invoke `typia.createValidate`/`typia.assert`
    // require the full TypeScript program + typia compiler plugin. All other TS files use
    // single-file `ts.transpileModule`, preserving exact TS CommonJS emit
    // (including dynamic `import()` -> CJS require) while avoiding full
    // typechecking per Jest worker. Full spec typechecking runs via
    // `bun run typecheck` (`tsc --noEmit`).
    'src[/\\\\]api-indexer[/\\\\](apiPayloadValidators|modelPayloadValidators)\\.ts$': [
      'ts-jest',
      { diagnostics: false }
    ],
    '^.+\\.(ts|tsx)$': '<rootDir>/scripts/jest-ts-transpile.cjs',
    '^.+\\.(js|jsx)$': ['babel-jest', { plugins: ['@babel/plugin-transform-modules-commonjs'] }]
  }
};
