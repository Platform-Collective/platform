module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  moduleNameMapper: {
    '^svelte/store$': '<rootDir>/src/__mocks__/svelte-store.ts'
  },
  projects: [
    {
      displayName: 'node',
      transform: {
        '^.+\\.[tj]s$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs' } }]
      },
      transformIgnorePatterns: ['node_modules/(?!(svelte/|\\.pnpm/svelte@))'],
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
      testPathIgnorePatterns: ['/node_modules/', '/workbench-tab-presenter\\.test\\.ts$'],
      // workbench.ts imports the ESM Svelte store. Use the local stand-in for the Node suites.
      moduleNameMapper: {
        '^svelte/store$': '<rootDir>/src/__mocks__/svelte-store.ts'
      }
    },
    {
      displayName: 'svelte-dom',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['**/workbench-tab-presenter.test.ts'],
      transform: {
        '^.+\\.ts$': 'ts-jest',
        '^.+\\.(svelte|js)$': '<rootDir>/../../packages/presentation/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
    }
  ]
}
