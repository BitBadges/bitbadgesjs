/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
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
    '^.+\\.(ts|tsx)?$': 'ts-jest',
    '^.+\\.(js|jsx)$': ['babel-jest', { plugins: ['@babel/plugin-transform-modules-commonjs'] }]
  }
};
