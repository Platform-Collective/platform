// SPDX-License-Identifier: EPL-2.0

module.exports = {
  projects: [
    {
      displayName: 'node',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
      testPathIgnorePatterns: ['.*list-item-selection\\.test\\.ts$', '.*doc-nav-link-selection\\.test\\.ts$'],
      moduleNameMapper: {
        '^svelte/store$': '<rootDir>/src/__mocks__/svelte-store.ts'
      }
    },
    {
      displayName: 'svelte-dom',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['**/list-item-selection.test.ts', '**/doc-nav-link-selection.test.ts'],
      transform: {
        '^.+\\.ts$': 'ts-jest',
        '^.+\\.(svelte|js)$': '<rootDir>/../../packages/presentation/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
    }
  ]
}
