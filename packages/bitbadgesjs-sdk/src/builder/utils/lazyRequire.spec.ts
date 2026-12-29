import { findModuleFileFromStack } from './lazyRequire.js';

describe('findModuleFileFromStack', () => {
  it('preserves macOS/POSIX paths containing spaces inside parenthesized V8 frames', () => {
    const stack = [
      'Error',
      '    at getCjsRequireFor (/Users/Jane Doe/My Projects/bitbadges/dist/cjs/builder/utils/lazyRequire.js:61:19)',
      '    at Object.read (/Users/Jane Doe/My Projects/bitbadges/dist/cjs/builder/resources/registry.js:35:18)'
    ].join('\n');

    expect(findModuleFileFromStack('builder/resources/registry', stack)).toBe(
      '/Users/Jane Doe/My Projects/bitbadges/dist/cjs/builder/resources/registry.js'
    );
  });

  it('preserves macOS/POSIX paths containing spaces in bare `at ` frames', () => {
    const stack = [
      'Error',
      '    at /Users/Jane Doe/My Projects/bitbadges/dist/cjs/builder/lifecycle-catalog.js:12:5'
    ].join('\n');

    expect(findModuleFileFromStack('builder/lifecycle-catalog', stack)).toBe(
      '/Users/Jane Doe/My Projects/bitbadges/dist/cjs/builder/lifecycle-catalog.js'
    );
  });

  it('decodes macOS/POSIX `file://` URLs with percent-encoded spaces', () => {
    const stack = [
      'Error',
      '    at loadResourceModule (file:///Users/Jane%20Doe/My%20Projects/bitbadges/dist/esm/builder/resources/registry.js:35:18)'
    ].join('\n');

    expect(findModuleFileFromStack('builder/resources/registry', stack)).toBe(
      '/Users/Jane Doe/My Projects/bitbadges/dist/esm/builder/resources/registry.js'
    );
  });

  it('preserves Windows drive-letter paths containing spaces in parenthesized and bare frames', () => {
    const parenthesized = [
      'Error',
      '    at loadResourceModule (C:\\Program Files\\My App\\node_modules\\bitbadges\\dist\\cjs\\builder\\resources\\registry.js:35:18)'
    ].join('\n');
    expect(findModuleFileFromStack('builder/resources/registry', parenthesized)).toBe(
      'C:\\Program Files\\My App\\node_modules\\bitbadges\\dist\\cjs\\builder\\resources\\registry.js'
    );

    const bare = [
      'Error',
      '    at C:\\Users\\Jane Doe\\App Data\\bitbadges\\dist\\cjs\\builder\\lifecycle-catalog.js:10:3'
    ].join('\n');
    expect(findModuleFileFromStack('builder/lifecycle-catalog', bare)).toBe(
      'C:\\Users\\Jane Doe\\App Data\\bitbadges\\dist\\cjs\\builder\\lifecycle-catalog.js'
    );
  });

  it('decodes Windows `file:///` URLs with spaces', () => {
    const stack = [
      'Error',
      '    at loadResourceModule (file:///C:/Program%20Files/My%20App/dist/esm/builder/resources/registry.js:35:18)'
    ].join('\n');

    expect(findModuleFileFromStack('builder/resources/registry', stack)).toBe(
      'C:/Program Files/My App/dist/esm/builder/resources/registry.js'
    );
  });

  it('preserves JSC/Bun `@`-delimited frames containing spaces', () => {
    const stack = [
      'loadResourceModule@/Users/Jane Doe/My Projects/bitbadges/src/builder/resources/registry.ts:35:18'
    ].join('\n');

    expect(findModuleFileFromStack('builder/resources/registry', stack)).toBe(
      '/Users/Jane Doe/My Projects/bitbadges/src/builder/resources/registry.ts'
    );
  });

  it('returns undefined when no frame matches the target subpath', () => {
    const stack = 'Error\n    at foo (/Users/Jane Doe/other/file.js:1:1)';
    expect(findModuleFileFromStack('builder/resources/registry', stack)).toBeUndefined();
  });
});
