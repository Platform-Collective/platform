module.exports = {
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs' } }]
  },
  transformIgnorePatterns: ['node_modules/(?!(svelte/|\\.pnpm/svelte@))'],
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  // workbench.ts imports `svelte/store`, which ships as ESM and cannot be required
  // under the ts-jest CommonJS runtime. Map it to the local stand-in.
  moduleNameMapper: {
    '^svelte/store$': '<rootDir>/src/__mocks__/svelte-store.ts'
  }
}
