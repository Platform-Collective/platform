module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testEnvironmentOptions: {
    // A test in jsdom loads the packages as Node does, without the `browser` export condition: the browser
    // builds it would pick are ES modules, which cannot run as CommonJS.
    customExportConditions: ['']
  },
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  roots: ["./src"],
  coverageReporters: ["text-summary", "html"]
}
