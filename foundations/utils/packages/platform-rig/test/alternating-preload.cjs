// SPDX-License-Identifier: EPL-2.0

// Preloaded with --require by test/format.test.mjs. It wraps the Prettier output of bin/format.js, so
// that every call returns a different trailing line: a controlled change that never settles.

const Module = require('node:module')

const originalLoad = Module._load
let turns = 0

Module._load = function (request, parent, isMain) {
  const loaded = originalLoad.call(this, request, parent, isMain)

  if (request !== 'prettier' || parent?.filename?.split(/[\\/]/).pop() !== 'format.js') {
    return loaded
  }

  return new Proxy(loaded, {
    get (target, key) {
      if (key !== 'format') {
        return Reflect.get(target, key)
      }

      return async (...args) => `${await target.format(...args)}// alternating transform ${turns++ % 2}\n`
    }
  })
}
