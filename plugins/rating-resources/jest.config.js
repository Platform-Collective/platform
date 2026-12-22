module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '^.+\\.(js|svelte)$': '<rootDir>/svelte-jest-transformer.js'
  },
  transformIgnorePatterns: ['node_modules/(?!(?:\\.pnpm/)?svelte(?:/|@))'],
  moduleNameMapper: {
    '^\\./ReactionPresenter\\.svelte$': '<rootDir>/src/__tests__/fixtures/ReactionPresenterStub.svelte'
  }
}
