module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '^.+\\.(js|svelte)$': '<rootDir>/test/svelte-transformer.cjs'
  },
  transformIgnorePatterns: ['node_modules/(?!(?:\\.pnpm/)?svelte(?:/|@))']
}
