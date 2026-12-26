module.exports = {
  projects: [
    {
      displayName: 'node',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
      testPathIgnorePatterns: ['\\.dom\\.test\\.ts$'],
      transform: {
        '^.+\\.tsx?$': 'ts-jest',
        '^.+\\.(js|svelte)$': '<rootDir>/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['node_modules/(?!(?:\\.pnpm/)?svelte(?:/|@))']
    },
    {
      displayName: 'svelte-dom',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['**/*.dom.test.ts'],
      transform: {
        '^.+\\.ts$': 'ts-jest',
        '^.+\\.(svelte|js)$': '<rootDir>/../../packages/presentation/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
    }
  ]
}
