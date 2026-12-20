module.exports = {
  projects: [
    {
      displayName: 'node',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
      testPathIgnorePatterns: ['\\.dom\\.test\\.ts$']
    },
    {
      displayName: 'svelte-dom',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['**/*.dom.test.ts'],
      transform: {
        '^.+\\.ts$': 'ts-jest',
        '^.+\\.(svelte|js)$': '<rootDir>/../presentation/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
    }
  ]
}
