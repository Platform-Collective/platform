import config from '@hcengineering/platform-rig/profiles/ui/eslint.config.mjs'

export default [
  ...config,
  {
    files: ['eslint.config.mjs', 'jest.config.js', 'test/*.cjs'],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.mjs', 'jest.config.js', 'test/*.cjs']
        }
      }
    }
  },
  {
    files: ['test/*.cjs'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      'svelte/no-inner-declarations': 'off'
    }
  }
]
