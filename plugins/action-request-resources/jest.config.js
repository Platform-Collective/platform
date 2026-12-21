// SPDX-License-Identifier: EPL-2.0
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  transform: {
    '^.+\\.ts$': 'ts-jest',
    '^.+\\.(svelte|js)$': '<rootDir>/../../packages/presentation/config/jest/svelte-transformer.cjs'
  },
  moduleNameMapper: {
    '^@hcengineering/text$': '<rootDir>/../../foundations/core/packages/text-core/src/index.ts'
  },
  transformIgnorePatterns: ['node_modules/(?!svelte/|\\.pnpm/svelte@)']
}
