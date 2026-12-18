module.exports = {
  projects: [
    {
      displayName: 'node',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
      testPathIgnorePatterns: ['/node_modules/', '/list-first-render\\.test\\.ts$'],
      // These suites use a stand-in for the ESM Svelte store.
      moduleNameMapper: {
        '^svelte/store$': '<rootDir>/src/__mocks__/svelte-store.ts'
      }
    },
    {
      displayName: 'svelte-dom',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['**/list-first-render.test.ts'],
      transform: {
        '^.+\\.ts$': 'ts-jest',
        '^.+\\.(svelte|js)$': '<rootDir>/../../packages/presentation/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
    }
  ]
}
