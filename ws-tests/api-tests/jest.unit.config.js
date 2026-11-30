// SPDX-License-Identifier: EPL-2.0

const config = require('./jest.config')

module.exports = {
  ...config,
  // These suites need the running workspace stack. The workspace test job uses jest.config.js.
  testPathIgnorePatterns: [
    ...(config.testPathIgnorePatterns ?? ['/node_modules/']),
    '<rootDir>/src/__tests__/(cursor|rest|storage)\\.test\\.ts$'
  ]
}
