module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '^.+\\.(js|svelte)$': '<rootDir>/src/__tests__/svelte-jest-transformer.js'
  },
  transformIgnorePatterns: ['node_modules/(?!(?:\\.pnpm/)?svelte(?:/|@))']
}
