module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  transform: {
    '^.+\\.ts$': 'ts-jest',
    // Compile Svelte components and their real ESM stores for the CommonJS Jest runtime.
    '^.+\\.(svelte|js)$': '<rootDir>/test/svelte-transformer.cjs'
  },
  transformIgnorePatterns: ['/node_modules/(?!svelte/|\\.pnpm/svelte@)']
}
