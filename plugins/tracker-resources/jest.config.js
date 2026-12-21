module.exports = {
  projects: [
    {
      displayName: 'node',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
      testPathIgnorePatterns: ['/node_modules/', '/move-project-shortcut\\.test\\.ts$'],
      moduleNameMapper: {
        // Keep Svelte and its transitive imports out of the Node suites.
        '^@hcengineering/ui$': '<rootDir>/node_modules/@hcengineering/ui/src/colors.ts'
      }
    },
    {
      displayName: 'svelte-dom',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      testMatch: ['**/move-project-shortcut.test.ts'],
      transform: {
        '^.+\\.ts$': 'ts-jest',
        '^.+\\.(svelte|js)$': '<rootDir>/../../packages/presentation/test/svelte-transformer.cjs'
      },
      transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
    }
  ]
}
