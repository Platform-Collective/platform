module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '^.+\\.(js|svelte)$': '<rootDir>/svelte-jest-transformer.js'
  },
  transformIgnorePatterns: ['node_modules/(?!(?:\\.pnpm/)?svelte(?:/|@))'],
  moduleNameMapper: {
    '^svelte/store$': '<rootDir>/src/__mocks__/svelte-store.ts',
    '^@hcengineering/text$': '<rootDir>/src/__tests__/fixtures/text-stub.ts',
    '^\\./(?:TagReferencePresenter|TagItem|TagsReferencePresenter|TagsItemPresenter)\\.svelte$':
      '<rootDir>/src/__tests__/fixtures/TagReferenceStub.svelte'
  }
}
